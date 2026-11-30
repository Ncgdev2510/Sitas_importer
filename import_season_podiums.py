"""
Extractor ágil de Podios Históricos por Temporada desde Clupik.

Descarga únicamente las fases decisivas (Copa de Oro / Plata / Bronce / Playoffs /
Puestos / Fase Regular en categorías sin playoff) de una temporada pasada en Clupik
sin bajar los calendarios completos de fase regular (~5-10x más rápido que sync.py),
actualiza historical_podiums.json y regenera web/podiums.json.

Soporta tanto el formato moderno de títulos de Clupik (2022-2026: "2026 | PRIMERA A | CLAUSURA")
como los formatos históricos (2018-2021: "2018 | FCCF APERTURA | PRIMERA A",
"2019 | FCCF TORNEO ANUAL | CADETAS", "2021 | FCCF TRANSICION | SUB 17", "2018 | LIGA NACIONAL | CADC").

Ejemplos de uso:
    python import_season_podiums.py --season-id 8270
    python import_season_podiums.py --url "https://clupik.pro/es/manager/260550/tournaments?season=8270&category=&sex=&tournament_status="
    python import_season_podiums.py --season-id 8270 --dry-run
"""

from __future__ import annotations

import argparse
import html as html_lib
import json
import logging
import re
import sys
import time
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))

from infrastructure.clupik.client import ClupikClient
from infrastructure.clupik.parser import (
    generate_playoff_standings,
    get_phase_start_position,
    has_knockout_rounds,
    is_playoff_phase,
    parse_calendar,
    parse_playoff_bracket,
    parse_ranking_phases,
    parse_standings,
    parse_tournament_list,
    parse_tournament_metadata,
)
from infrastructure.db.queries import (
    _find_team_last_bracket_match,
    _format_bracket_detail,
    _pretty_cup_name,
    export_podiums_for_frontend,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger("import_season_podiums")


# Tokens que identifican competencia/organizador y NO son nombre de categoría
_COMP_SEGMENT_PATTERNS = [
    r"\bfccf\b",
    r"\bcadc\b",
    r"\bapertura\b",
    r"\bclausura\b",
    r"\btransici[oó]n\b",
    r"\btorneo\s+anual\b",
    r"\banual\b",
    r"\bclasificatorio\b",
    r"\bliga\s+nacional\b",
    r"\bliga\s+federal\b",
    r"\bargentino\b",
    r"\bbeach\s+cesto\b",
    r"\bfederaci[oó]n\b",
    r"\bclupik\b",
    r"\bclasificaci[oó]n\b",
    r"\bcalendario\b",
    r"^\d{4}$",
]


def _is_comp_or_meta_segment(seg: str) -> bool:
    s = (seg or "").strip().lower()
    if not s:
        return True
    # Si el segmento mezcla competencia + categoría (ej. "CLASIFICATORIO SUB 17" o "LIGA NACIONAL SUB 14"),
    # NO lo descartamos por completo; lo limpiaremos aparte.
    has_cat_hint = bool(
        re.search(
            r"\b(primera|sub\s*\d+|maxi\s*\d*|mayores|cadetas?|infantiles|juveniles|mini|premini)\b",
            s,
            re.IGNORECASE,
        )
    )
    if has_cat_hint:
        return False
    return any(re.search(pat, s, re.IGNORECASE) for pat in _COMP_SEGMENT_PATTERNS)


def _strip_comp_words(text: str) -> str:
    """Quita prefijos/etiquetas de competencia de un segmento para dejar solo la categoría."""
    s = (text or "").strip()
    patterns = [
        r"\b20\d{2}\b",
        r"\bfccf\b",
        r"\bcadc\b",
        r"\bconfederaci[oó]n\s+argentina.*$",
        r"\bfederaci[oó]n\s+de\s+cestoball.*$",
        r"\bliga\s+nacional\b",
        r"\bliga\s+federal\b",
        r"\bcestoball\b",
        r"\bde\s+cestoball\b",
        r"\bcampeonato\s+argentino\b",
        r"\bargentino\b",
        r"\btorneo\s+anual\b",
        r"\btransici[oó]n\b",
        r"\bapertura\b",
        r"\bclausura\b",
        r"\bclasificatorio\b",
        r"\bbeach\s+cesto\b",
    ]
    for pat in patterns:
        s = re.sub(pat, " ", s, flags=re.IGNORECASE)
    s = re.sub(r"[\|\-–]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip(" .,-|")
    return s


def _normalize_category_name(raw_cat: str, sex: str = "", is_argentino: bool = False, is_national: bool = False) -> str:
    """Normaliza variantes históricas de categorías (2018-2026) a nombres limpios y consistentes."""
    c = (raw_cat or "").strip()
    cu = c.upper()
    sex_u = (sex or "").strip().upper()

    # Variantes con comillas como Mayores "B" Femenino -> Mayores B
    cu = cu.replace('"', "").replace("'", "")
    cu = re.sub(r"\s+", " ", cu).strip()

    if is_argentino:
        if "SUB 14" in cu or "INFANTIL" in cu:
            return "SUB 14"
        if "SUB 17" in cu or "CADET" in cu:
            return "SUB 17"
        if "MAYOR" in cu or "PRIMERA" in cu:
            if "MASC" in cu or "MASC" in sex_u:
                return "MAYORES MASCULINO"
            return "MAYORES FEMENINO"
        return cu or "GENERAL"

    if is_national:
        if "SUB 14" in cu or "INFANTIL" in cu:
            return "Sub 14"
        if "SUB 17" in cu or "CADET" in cu:
            return "Sub 17"
        if "SUB 20" in cu or "JUVENIL" in cu:
            return "Sub 20"
        if "MASC" in cu or ("MASC" in sex_u and ("MAYOR" in cu or "PRIMERA" in cu)):
            return "Primera Masculino"
        if re.search(r"\bMAYORES\s+B\b|\bPRIMERA\s+B\b", cu):
            return "Mayores B"
        if "MAYOR" in cu or "PRIMERA" in cu:
            return "Mayores Femenina"
        return c.title() if c else "Mayores Femenina"

    # Torneos Metropolitanos
    if re.search(r"\bSUB\s*14\s*FLEX\b", cu):
        return "SUB 14 FLEX"
    if re.search(r"\bSUB\s*17\s*FLEX\b", cu):
        return "SUB 17 FLEX"
    if re.search(r"\bSUB\s*14\b", cu) or "INFANTIL" in cu:
        return "SUB 14"
    if re.search(r"\bSUB\s*17\b", cu) or "CADET" in cu:
        return "SUB 17"
    if re.search(r"\bSUB\s*20\b", cu) or "JUVENIL" in cu:
        return "SUB 20"
    if re.search(r"\bSUB\s*12\b", cu) or cu == "MINI":
        return "SUB 12"
    if re.search(r"\bMAXI\s*30\b", cu) or cu == "MAXI":
        return "MAXI 30"
    if "PRIMERA" in cu and ("MASC" in cu or "MASC" in sex_u):
        return "PRIMERA MASCULINO"
    if "MAYOR" in cu and ("MASC" in cu or "MASC" in sex_u):
        return "PRIMERA MASCULINO"
    if re.search(r"\bPRIMERA\s+A\b", cu):
        return "PRIMERA A"
    if re.search(r"\bPRIMERA\s+B\b", cu):
        return "PRIMERA B"
    return cu


def resolve_tournament_identity(
    t_name: str,
    t_season: str,
    t_category: str,
    t_sex: str,
    html_meta: dict[str, Any],
    base_html: str = "",
) -> dict[str, Any]:
    """
    Resuelve de forma robusta (season, scope, competition, category, is_argentino, should_skip)
    soportando títulos 2022-2026 ("2026 | PRIMERA A | CLAUSURA") y 2018-2021
    ("2018 | FCCF APERTURA | PRIMERA A", "2019 | FCCF TORNEO ANUAL | CADETAS",
    "2021 | FCCF TRANSICION | SUB 17", "2018 | LIGA NACIONAL | CADC").
    """
    season = str(t_season or html_meta.get("season") or "").strip()

    # Juntar todos los segmentos disponibles del título HTML y del nombre en la tabla
    raw_segments: list[str] = []
    if base_html:
        m_title = re.search(r"<title>(.*?)</title>", base_html, re.IGNORECASE | re.DOTALL)
        if m_title:
            title_clean = html_lib.unescape(m_title.group(1))
            raw_segments.extend(p.strip() for p in title_clean.split("|") if p.strip())
    if t_name:
        raw_segments.extend(p.strip() for p in html_lib.unescape(t_name).split("|") if p.strip())
    for k in ("category", "edition"):
        v = html_meta.get(k)
        if v:
            raw_segments.append(html_lib.unescape(str(v)).strip())

    full_text_upper = " | ".join(raw_segments + [t_category or "", t_sex or ""]).upper()

    # 1. Omitir categorías formativas/recreativas sin tabla competitiva
    if re.search(r"\b(SUB\s*10|PRE[\s-]*MINI)\b", full_text_upper):
        return {"should_skip": True}

    # 2. Detectar tipo de competencia (CLASIFICATORIO debe chequearse ANTES que LIGA NACIONAL)
    is_argentino = "ARGENTINO" in full_text_upper
    is_clasificatorio = "CLASIFICATORIO" in full_text_upper
    is_liga_fed = "LIGA FEDERAL" in full_text_upper
    is_liga_nac = "LIGA NACIONAL" in full_text_upper
    is_beach = "BEACH" in full_text_upper

    if is_argentino:
        scope = "NACIONAL"
        competition = "Argentino"
    elif is_beach:
        scope = "METRO"
        competition = "Beach Cesto"
    elif is_clasificatorio:
        scope = "METRO"
        # Si el título refiere a una Liga de otro año (ej. "2020 | CLASIFICATORIO ..." jugado en temporada 2019)
        m_title_year = re.search(r"\b(20\d{2})\b", t_name or "")
        if m_title_year and season and m_title_year.group(1) != season:
            competition = f"Clasificatorio {m_title_year.group(1)}"
        else:
            competition = "Clasificatorio"
    elif is_liga_fed:
        scope = "NACIONAL"
        competition = "Liga Federal"
    elif is_liga_nac:
        scope = "NACIONAL"
        competition = "Liga Nacional"
    elif "CLAUSURA" in full_text_upper:
        scope = "METRO"
        competition = "Clausura"
    elif "APERTURA" in full_text_upper:
        scope = "METRO"
        competition = "Apertura"
    elif re.search(r"TRANSICI[OÓ]N", full_text_upper):
        scope = "METRO"
        competition = "Transición"
    elif "TORNEO ANUAL" in full_text_upper or re.search(r"\bANUAL\b", full_text_upper):
        scope = "METRO"
        competition = "Torneo Anual"
    else:
        scope = "METRO"
        competition = "Torneo"

    is_national = scope == "NACIONAL" and not is_argentino

    # 3. Extraer la categoría real (sin confundirla con "FCCF APERTURA", "CADC", etc.)
    candidate_cat = ""
    # Primero buscar segmentos no-competencia en t_name (suele ser la fuente más precisa)
    name_parts = [p.strip() for p in (t_name or "").split("|") if p.strip()]
    for seg in name_parts:
        if not _is_comp_or_meta_segment(seg):
            cleaned = _strip_comp_words(seg)
            if cleaned:
                candidate_cat = cleaned
                break

    # Si no apareció en t_name, buscar en los segmentos del <title>
    if not candidate_cat:
        for seg in raw_segments:
            if not _is_comp_or_meta_segment(seg):
                cleaned = _strip_comp_words(seg)
                if cleaned:
                    candidate_cat = cleaned
                    break

    # Fallback: columna dedicada "Categoría" de la tabla de Clupik (muy útil para "2018 | LIGA NACIONAL | CADC")
    if not candidate_cat and t_category:
        candidate_cat = _strip_comp_words(t_category) or t_category.strip()

    # Si sigue siendo genérico ("MAYORES" sin especificar A/B/Masc) y t_category es más específico, usarlo
    if candidate_cat.upper() in ("", "CADC", "FCCF", "TORNEO") and t_category:
        candidate_cat = t_category.strip()

    norm_cat = _normalize_category_name(
        candidate_cat, sex=t_sex, is_argentino=is_argentino, is_national=is_national
    )

    if re.search(r"\b(SUB\s*10|PRE[\s-]*MINI)\b", norm_cat.upper()):
        return {"should_skip": True}

    return {
        "should_skip": False,
        "season": season,
        "scope": scope,
        "competition": competition,
        "category": norm_cat,
        "is_argentino": is_argentino,
        "is_national": is_national,
    }


def _extract_phase_data(
    client: ClupikClient,
    tournament_id: int,
    phase: dict[str, Any],
    base_html: str,
    season: str,
) -> dict[str, Any]:
    """Descarga y parsea únicamente la tabla/cuadro de una fase (sin bajar calendario innecesario)."""
    phase_id = phase["phase_id"]
    phase_name = phase["name"]
    html = base_html if phase.get("is_active") else client.get_ranking(tournament_id, phase_id)

    is_po = is_playoff_phase(html) if html else False
    bracket_dict = None
    standings_objs = []

    if is_po:
        matches, bracket_dict = parse_playoff_bracket(
            html, tournament_id, phase_id, phase_name, season=season
        )
        standings_objs = generate_playoff_standings(
            matches, tournament_id, phase_id, phase_name, bracket_dict=bracket_dict
        )
    else:
        standings_objs = parse_standings(html, tournament_id, phase_id, phase_name) if html else []
        # Caso Argentinos / Clasificatorio: fases "PUESTOS 1° - 4°" sin tabla HTML pero con partidos knockout en calendario
        if not standings_objs and any(w in phase_name.upper() for w in ["PUESTO", "FINAL", "PLAYOFF", "PLAY OFF", "COPA"]):
            cal_html = client.get_calendar(tournament_id, phase_id)
            if cal_html:
                cal_matches = parse_calendar(cal_html, tournament_id, phase_id, phase_name)
                if cal_matches and has_knockout_rounds(cal_matches):
                    is_po = True
                    standings_objs = generate_playoff_standings(
                        cal_matches, tournament_id, phase_id, phase_name
                    )
                    rounds_map: dict[str, list[dict[str, Any]]] = {}
                    for m in cal_matches:
                        r_name = m.round_name or "Eliminatoria"
                        rounds_map.setdefault(r_name, []).append({
                            "home_club": {
                                "name": m.home_club.name,
                                "is_winner": bool(
                                    m.played
                                    and m.home_score is not None
                                    and m.away_score is not None
                                    and m.home_score > m.away_score
                                ),
                            },
                            "away_club": {
                                "name": m.away_club.name,
                                "is_winner": bool(
                                    m.played
                                    and m.home_score is not None
                                    and m.away_score is not None
                                    and m.away_score > m.home_score
                                ),
                            },
                            "games": [{
                                "home_score": m.home_score,
                                "away_score": m.away_score,
                                "played": bool(m.played),
                            }],
                            "played": bool(m.played),
                            "is_finished": bool(m.played),
                        })
                    bracket_dict = {
                        "rounds": [{"round_name": rn, "matches": ms} for rn, ms in rounds_map.items()]
                    }

    # Corregir posiciones == 0 y aplicar offset de rango (ej. Puestos 5° - 8° todos contra todos)
    start_pos = get_phase_start_position(phase_name)
    raw_positions = [s.position for s in standings_objs]
    needs_offset = (not is_po) and start_pos > 1 and raw_positions and min(p for p in raw_positions if p > 0) == 1 if any(p > 0 for p in raw_positions) else False

    standings_dicts = []
    for idx, s in enumerate(standings_objs):
        pos = s.position if s.position and s.position > 0 else (idx + 1)
        if needs_offset:
            pos = start_pos + pos - 1
        standings_dicts.append({
            "position": pos,
            "club_name": s.club.name,
            "played": s.played,
            "won": s.won,
            "lost": s.lost,
            "points": s.points,
        })

    return {
        "phase_id": phase_id,
        "name": phase_name,
        "is_playoff": is_po,
        "bracket": bracket_dict,
        "standings": standings_dicts,
    }


def extract_season_podiums(
    client: ClupikClient,
    manager_id: int,
    season_id: int,
    club_name: str = "SITAS",
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], set[str]]:
    """
    Recorre los torneos de la temporada `season_id` en Clupik y devuelve:
      (club_entries, argentino_entries, seasons_seen) listos para historical_podiums.json.
    """
    logger.info("Descargando listado de torneos (manager=%s, season_id=%s)...", manager_id, season_id)
    list_html = client.get_tournament_list(manager_id, season_id=season_id)
    tournaments = parse_tournament_list(list_html)
    logger.info("Encontrados %s torneos en la temporada.", len(tournaments))
    if not tournaments:
        title_m = re.search(r"<title>(.*?)</title>", list_html or "", re.IGNORECASE | re.DOTALL)
        logger.warning(
            "No se encontraron torneos en la tabla HTML (bytes=%s, title=%r). "
            "Verificá que el season_id=%s sea correcto.",
            len(list_html or ""),
            title_m.group(1).strip() if title_m else None,
            season_id,
        )

    club_entries: list[dict[str, Any]] = []
    argentino_entries: list[dict[str, Any]] = []
    seasons_seen: set[str] = set()
    target_upper = club_name.strip().upper()

    for idx, t in enumerate(tournaments, 1):
        quick_id = resolve_tournament_identity(t.name, t.season, t.category, t.sex, {})
        if quick_id.get("should_skip"):
            logger.info("[%s/%s] Omitiendo %s (formativa Sub 10 / Premini).", idx, len(tournaments), t.name)
            continue

        logger.info("[%s/%s] Analizando %s (id=%s, cat_col=%s)...", idx, len(tournaments), t.name, t.clupik_id, t.category)
        try:
            base_html = client.get_ranking(t.clupik_id)
        except Exception as exc:
            logger.warning("  -> Error descargando torneo %s: %s", t.clupik_id, exc)
            continue

        html_meta = parse_tournament_metadata(base_html)
        ident = resolve_tournament_identity(t.name, t.season, t.category, t.sex, html_meta, base_html)
        if ident.get("should_skip"):
            continue

        season = ident["season"]
        if season:
            seasons_seen.add(season)
        scope = ident["scope"]
        competition = ident["competition"]
        display_cat = ident["category"]
        is_argentino = ident["is_argentino"]
        is_national = ident["is_national"]

        phases_meta = parse_ranking_phases(base_html, t.clupik_id)
        if not phases_meta:
            phases_meta = [{"tournament_id": t.clupik_id, "phase_id": 0, "name": "FASE REGULAR", "is_active": True}]

        decisive_meta = [
            p for p in phases_meta
            if any(
                w in p["name"].upper()
                for w in ["POSICIONES FINALES", "COPA", "PLAYOFF", "PLAY OFF", "PUESTO", "ORO", "PLATA", "BRONCE", "FINAL", "DEFINICI", "1°", "1º", "5°", "5º", "9°", "9º"]
            )
        ]
        phases_to_fetch = decisive_meta if decisive_meta else phases_meta

        fetched_phases: list[dict[str, Any]] = []
        for pm in phases_to_fetch:
            try:
                p_data = _extract_phase_data(client, t.clupik_id, pm, base_html, season)
                fetched_phases.append(p_data)
            except Exception as exc:
                logger.warning("  -> Error en fase '%s': %s", pm["name"], exc)

        # --- Caso 1: Campeonato Argentino (Selección Capital Federal) ---
        if is_argentino:
            cap_phase = None
            cap_st = None
            for p in fetched_phases:
                st = next((s for s in p["standings"] if "CAPITAL" in s["club_name"].upper()), None)
                if st:
                    cap_phase = p
                    cap_st = st
                    break
            if not cap_st:
                logger.info("  -> Capital Federal no encontrado en fases decisivas de %s.", t.name)
                continue

            detail = f"{cap_st['won']} PG - {cap_st['lost']} PP"
            status = "finalizado"
            pos: int | None = cap_st["position"]
            if cap_phase and cap_phase.get("bracket"):
                br_info = _find_team_last_bracket_match(cap_phase, cap_st["club_name"])
                if br_info:
                    detail = _format_bracket_detail(br_info)
                    if not br_info["played"]:
                        status = "pendiente"
                        pos = None

            argentino_entries.append({
                "season": season,
                "category": display_cat,
                "clupik_id": t.clupik_id,
                "venue": "",
                "position": pos,
                "status": status,
                "final_detail": detail,
                "players": [],
                "staff": [],
                "note": "",
            })
            logger.info("  -> [ARGENTINO] %s %s: #%s (%s)", season, display_cat, pos, detail)
            continue

        # --- Caso 2: Torneo del Club (Metropolitano o Liga Nacional / Federal) ---
        sitas_teams: list[str] = []
        for p in fetched_phases:
            for s in p["standings"]:
                cn = s["club_name"].strip()
                if target_upper in cn.upper() and cn not in sitas_teams:
                    sitas_teams.append(cn)

        if not sitas_teams:
            logger.info("  -> %s no participó en fases decisivas de %s.", club_name, t.name)
            continue

        for team_name in sitas_teams:
            team_phases = []
            for p in fetched_phases:
                st = next((s for s in p["standings"] if s["club_name"].strip() == team_name), None)
                if st:
                    team_phases.append((p, st))
            if not team_phases:
                continue

            # Elegir fase decisiva del equipo
            pos_finales = next(((p, st) for p, st in team_phases if "POSICIONES FINALES" in p["name"].upper()), None)
            extra_detail_phase = None
            if pos_finales:
                chosen_p, chosen_st = pos_finales
                po_tps = [(p, st) for p, st in team_phases if p.get("is_playoff")]
                if po_tps:
                    extra_detail_phase = po_tps[-1][0]
            else:
                secondary = [
                    (p, st) for p, st in team_phases
                    if any(w in p["name"].upper() for w in ["PLATA", "BRONCE", "5°", "5º", "9°", "9º", "13°", "13º"])
                ]
                primary = [(p, st) for p, st in team_phases if (p, st) not in secondary]
                if primary and secondary:
                    p_prim, st_prim = primary[0]
                    chosen_p, chosen_st = (p_prim, st_prim) if st_prim["position"] <= 4 else secondary[-1]
                elif primary:
                    chosen_p, chosen_st = primary[-1]
                else:
                    chosen_p, chosen_st = secondary[-1]

            # Omitir si no jugó ningún partido y es categoría Mini/formativa (0-0)
            if chosen_st["played"] == 0 and chosen_st["won"] == 0 and chosen_st["lost"] == 0 and display_cat in ("SUB 12", "MINI"):
                continue

            cup_label = _pretty_cup_name(chosen_p["name"], is_national=is_national)
            is_sec = any(w in chosen_p["name"].upper() for w in ["PLATA", "BRONCE", "5°", "5º", "9°", "9º", "13°", "13º"])

            detail_phase = extra_detail_phase or chosen_p
            if detail_phase.get("is_playoff") and detail_phase.get("bracket"):
                br_info = _find_team_last_bracket_match(detail_phase, team_name)
                if br_info:
                    # En temporadas históricas ya finalizadas, evitar el texto "en curso"
                    if not br_info["is_finished"] and br_info["played"]:
                        br_info = dict(br_info, is_finished=True)
                    detail = _format_bracket_detail(br_info)
                else:
                    detail = f"{chosen_st['won']} PG - {chosen_st['lost']} PP"
            else:
                detail = f"{chosen_st['won']} PG - {chosen_st['lost']} PP"

            entry_cat = display_cat
            if team_name.upper().endswith(" B") and not entry_cat.upper().endswith(" B"):
                entry_cat = f"{display_cat} ({team_name})"

            pos_val = chosen_st["position"]
            club_entries.append({
                "season": season,
                "clupik_id": t.clupik_id,
                "scope": scope,
                "competition": competition,
                "category": entry_cat,
                "team": team_name,
                "cup": cup_label,
                "position": pos_val,
                "status": "finalizado",
                "detail": detail,
                "is_main_podium": pos_val in (1, 2, 3) and not is_sec,
                "note": "",
            })
            logger.info(
                "  -> [%s] %s | %s | %s (%s): #%s — %s",
                season, competition, entry_cat, team_name, cup_label, pos_val, detail,
            )

    return club_entries, argentino_entries, seasons_seen


def merge_into_historical_json(
    hist_path: Path,
    new_club: list[dict[str, Any]],
    new_arg: list[dict[str, Any]],
    replace_seasons: set[str] | None = None,
) -> dict[str, int]:
    """Fusiona en historical_podiums.json. Si replace_seasons está seteado, reemplaza
    limpiamente las entradas viejas de esa(s) temporada(s) preservando convocados/notas manuales."""
    if hist_path.exists():
        data = json.loads(hist_path.read_text(encoding="utf-8"))
    else:
        data = {"club_podiums": [], "argentinos": []}

    existing_club: list[dict[str, Any]] = data.get("club_podiums") or []
    existing_arg: list[dict[str, Any]] = data.get("argentinos") or []

    # Preservar notas/planteles manuales antes de reemplazar una temporada
    old_club_notes = {
        (str(e.get("season")), str(e.get("competition", "")).upper(), str(e.get("category", "")).upper()): e.get("note") or ""
        for e in existing_club
    }
    old_arg_manual = {
        (str(a.get("season")), str(a.get("category", "")).upper()): {
            "players": a.get("players") or [],
            "staff": a.get("staff") or [],
            "venue": a.get("venue") or "",
            "note": a.get("note") or "",
        }
        for a in existing_arg
    }

    if replace_seasons:
        existing_club = [e for e in existing_club if str(e.get("season")) not in replace_seasons]
        existing_arg = [a for a in existing_arg if str(a.get("season")) not in replace_seasons]

    club_idx = {
        (
            str(e.get("season")),
            str(e.get("competition", "")).upper(),
            str(e.get("category", "")).upper(),
            str(e.get("team", "")).upper(),
        ): i
        for i, e in enumerate(existing_club)
    }

    added_club = 0
    updated_club = 0
    for item in new_club:
        note_key = (str(item["season"]), item["competition"].upper(), item["category"].upper())
        if not item.get("note") and old_club_notes.get(note_key):
            item["note"] = old_club_notes[note_key]

        key = (
            str(item["season"]),
            item["competition"].upper(),
            item["category"].upper(),
            str(item.get("team", "")).upper(),
        )
        if key in club_idx:
            existing_club[club_idx[key]] = item
            updated_club += 1
        else:
            existing_club.append(item)
            club_idx[key] = len(existing_club) - 1
            added_club += 1

    arg_idx = {
        (str(a.get("season")), str(a.get("category", "")).upper()): i
        for i, a in enumerate(existing_arg)
    }

    added_arg = 0
    updated_arg = 0
    for item in new_arg:
        key = (str(item["season"]), item["category"].upper())
        saved = old_arg_manual.get(key)
        if saved:
            item["players"] = saved["players"] or item["players"]
            item["staff"] = saved["staff"] or item["staff"]
            item["venue"] = saved["venue"] or item["venue"]
            item["note"] = saved["note"] or item["note"]

        if key in arg_idx:
            existing_arg[arg_idx[key]] = item
            updated_arg += 1
        else:
            existing_arg.append(item)
            arg_idx[key] = len(existing_arg) - 1
            added_arg += 1

    data["club_podiums"] = existing_club
    data["argentinos"] = existing_arg
    hist_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

    return {
        "added_club": added_club,
        "updated_club": updated_club,
        "added_arg": added_arg,
        "updated_arg": updated_arg,
    }


def parse_clupik_url(url: str) -> tuple[int | None, int | None]:
    """Extrae (manager_id, season_id) de una URL de Clupik como /es/manager/260550/tournaments?season=8270."""
    m = re.search(r"/manager/(\d+)/", url)
    manager_id = int(m.group(1)) if m else None
    qs = parse_qs(urlparse(url).query)
    season_vals = qs.get("season")
    season_id = int(season_vals[0]) if season_vals and season_vals[0].isdigit() else None
    return manager_id, season_id


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Extrae ágilmente los resultados/podios de una temporada pasada desde Clupik."
    )
    parser.add_argument("--manager-id", type=int, default=260550, help="ID del manager en Clupik (default: 260550)")
    parser.add_argument("--season-id", type=int, default=None, help="ID numérico de temporada en Clupik (ej. 8270 para 2025)")
    parser.add_argument("--url", type=str, default=None, help="URL completa de Clupik con ?season=XXXX")
    parser.add_argument("--club", type=str, default="SITAS", help="Club objetivo (default: SITAS)")
    parser.add_argument("--dry-run", action="store_true", help="Solo muestra resultados sin modificar archivos")
    parser.add_argument("--no-replace", action="store_true", help="No elimina registros previos de la misma temporada al fusionar")
    args = parser.parse_args()

    manager_id = args.manager_id
    season_id = args.season_id

    if args.url:
        u_mgr, u_season = parse_clupik_url(args.url)
        if u_mgr is not None:
            manager_id = u_mgr
        if u_season is not None:
            season_id = u_season

    if season_id is None:
        parser.error("Debés indicar --season-id (ej. 8270) o --url con ?season=XXXX")

    start = time.monotonic()
    client = ClupikClient()
    club_entries, arg_entries, seasons_seen = extract_season_podiums(
        client, manager_id=manager_id, season_id=season_id, club_name=args.club
    )

    print("\n" + "=" * 70)
    print(f"  RESUMEN EXTRAÍDO (season_id={season_id}) en {time.monotonic() - start:.1f}s")
    print("=" * 70)
    print(f"  Podios/Resultados del Club ({len(club_entries)}):")
    for e in club_entries:
        print(f"    - [{e['season']}] {e['competition']:<14} | {e['category']:<20} | #{e['position']} ({e['cup']}) — {e['detail']}")
    if arg_entries:
        print(f"\n  Campeonatos Argentinos ({len(arg_entries)}):")
        for a in arg_entries:
            print(f"    - [{a['season']}] {a['category']:<20} | #{a['position']} — {a['final_detail']}")

    if args.dry_run:
        print("\n[DRY-RUN] No se modificó ningún archivo.")
        return

    hist_path = BASE_DIR / "historical_podiums.json"
    replace_set = None if args.no_replace else seasons_seen
    stats = merge_into_historical_json(hist_path, club_entries, arg_entries, replace_seasons=replace_set)
    out = export_podiums_for_frontend(BASE_DIR / "web" / "podiums.json", club_name=args.club)
    print(f"\n[OK] Actualizado {hist_path.name}: {stats}")
    print(f"[OK] Regenerado {out} ({round(out.stat().st_size / 1024, 1)} KB)")


if __name__ == "__main__":
    main()
