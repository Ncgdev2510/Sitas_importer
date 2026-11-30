"""
Extractor ágil de Podios Históricos por Temporada desde Clupik.

Descarga únicamente las fases decisivas (Copa de Oro / Plata / Bronce / Playoffs /
Puestos / Fase Regular en categorías sin playoff) de una temporada pasada en Clupik
sin bajar los calendarios completos de fase regular (~5-10x más rápido que sync.py),
actualiza historical_podiums.json y regenera web/podiums.json.

Ejemplos de uso:
    python import_season_podiums.py --season-id 8270
    python import_season_podiums.py --url "https://clupik.pro/es/manager/260550/tournaments?season=8270&category=&sex=&tournament_status="
    python import_season_podiums.py --season-id 8270 --dry-run
"""

from __future__ import annotations

import argparse
import json
import logging
import re
import sys
import time
from dataclasses import asdict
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
        if not standings_objs and any(w in phase_name.upper() for w in ["PUESTO", "FINAL", "PLAYOFF", "COPA"]):
            cal_html = client.get_calendar(tournament_id, phase_id)
            if cal_html:
                cal_matches = parse_calendar(cal_html, tournament_id, phase_id, phase_name)
                if cal_matches and has_knockout_rounds(cal_matches):
                    is_po = True
                    standings_objs = generate_playoff_standings(
                        cal_matches, tournament_id, phase_id, phase_name
                    )
                    # Construir bracket sintético mínimo para extraer detalle del último cruce
                    rounds_map: dict[str, list[dict[str, Any]]] = {}
                    for m in cal_matches:
                        r_name = m.round_name or "Eliminatoria"
                        rounds_map.setdefault(r_name, []).append({
                            "home_club": {"name": m.home_club.name, "is_winner": bool(m.played and m.home_score is not None and m.away_score is not None and m.home_score > m.away_score)},
                            "away_club": {"name": m.away_club.name, "is_winner": bool(m.played and m.home_score is not None and m.away_score is not None and m.away_score > m.home_score)},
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

    standings_dicts = [
        {
            "position": s.position,
            "club_name": s.club.name,
            "played": s.played,
            "won": s.won,
            "lost": s.lost,
            "points": s.points,
        }
        for s in standings_objs
    ]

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
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    Recorre los torneos de la temporada `season_id` en Clupik y devuelve:
      (club_entries, argentino_entries) listos para historical_podiums.json.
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
    target_upper = club_name.strip().upper()

    for idx, t in enumerate(tournaments, 1):
        name_upper = (t.name or "").upper()
        if "SUB 10" in name_upper or "MINI" in (t.category or "").upper():
            logger.info("[%s/%s] Omitiendo %s (formativa Sub 10).", idx, len(tournaments), t.name)
            continue

        logger.info("[%s/%s] Analizando %s (id=%s)...", idx, len(tournaments), t.name, t.clupik_id)
        try:
            base_html = client.get_ranking(t.clupik_id)
        except Exception as exc:
            logger.warning("  -> Error descargando torneo %s: %s", t.clupik_id, exc)
            continue

        meta = parse_tournament_metadata(base_html)
        season = str(meta.get("season") or t.season or "")
        cat = (meta.get("category") or t.category or "").strip()
        cat_upper = cat.upper()
        edition = (meta.get("edition") or "").strip()
        ed_upper = edition.upper()

        if cat_upper == "SUB 10" or cat_upper.startswith("SUB 10 "):
            continue

        phases_meta = parse_ranking_phases(base_html, t.clupik_id)
        if not phases_meta:
            phases_meta = [{"tournament_id": t.clupik_id, "phase_id": 0, "name": "FASE REGULAR", "is_active": True}]

        is_argentino = "ARGENTINO" in cat_upper or "ARGENTINO" in name_upper

        # Seleccionar solo las fases decisivas si existen copas/playoffs/puestos; si no, todas (ej. Sub 12)
        decisive_meta = [
            p for p in phases_meta
            if any(
                w in p["name"].upper()
                for w in ["POSICIONES FINALES", "COPA", "PLAYOFF", "PLAY OFF", "PUESTO", "ORO", "PLATA", "BRONCE", "FINAL", "DEFINICI"]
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
            clean_cat = cat_upper.replace("ARGENTINO", "").strip() or name_upper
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
                "category": clean_cat,
                "venue": "",
                "position": pos,
                "status": status,
                "final_detail": detail,
                "players": [],
                "staff": [],
                "note": "",
            })
            logger.info("  -> [ARGENTINO] %s %s: #%s (%s)", season, clean_cat, pos, detail)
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

        is_liga_fed = "LIGA FEDERAL" in cat_upper or "LIGA FEDERAL" in name_upper
        is_liga_nac = "LIGA NACIONAL" in cat_upper or "LIGA NACIONAL" in name_upper
        is_national = is_liga_fed or is_liga_nac

        if is_liga_fed:
            scope = "NACIONAL"
            competition = "Liga Federal"
            display_cat = cat.replace("LIGA FEDERAL", "").strip().title() or cat
        elif is_liga_nac:
            scope = "NACIONAL"
            competition = "Liga Nacional"
            display_cat = cat.replace("LIGA NACIONAL", "").strip().title() or cat
        elif "CLAUSURA" in ed_upper or "CLAUSURA" in name_upper:
            scope = "METRO"
            competition = "Clausura"
            display_cat = cat
        elif "APERTURA" in ed_upper or "APERTURA" in name_upper:
            scope = "METRO"
            competition = "Apertura"
            display_cat = cat
        elif "CLASIFICATORIO" in ed_upper or "CLASIFICATORIO" in name_upper:
            scope = "METRO"
            competition = "Clasificatorio"
            display_cat = cat
        else:
            scope = "METRO"
            competition = edition or "Torneo"
            display_cat = cat

        for team_name in sitas_teams:
            team_phases = []
            for p in fetched_phases:
                st = next((s for s in p["standings"] if s["club_name"].strip() == team_name), None)
                if st:
                    team_phases.append((p, st))
            if not team_phases:
                continue

            # Elegir fase decisiva del equipo (misma prioridad que queries.py)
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

            cup_label = _pretty_cup_name(chosen_p["name"], is_national=is_national)
            is_sec = any(w in chosen_p["name"].upper() for w in ["PLATA", "BRONCE", "5°", "5º", "9°", "9º", "13°", "13º"])

            detail_phase = extra_detail_phase or chosen_p
            if detail_phase.get("is_playoff") and detail_phase.get("bracket"):
                br_info = _find_team_last_bracket_match(detail_phase, team_name)
                detail = _format_bracket_detail(br_info) if br_info else f"{chosen_st['won']} PG - {chosen_st['lost']} PP"
            else:
                detail = f"{chosen_st['won']} PG - {chosen_st['lost']} PP"

            entry_cat = display_cat
            if team_name.upper().endswith(" B") and not entry_cat.upper().endswith(" B"):
                entry_cat = f"{display_cat} ({team_name})"

            pos_val = chosen_st["position"]
            club_entries.append({
                "season": season,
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

    return club_entries, argentino_entries


def merge_into_historical_json(
    hist_path: Path,
    new_club: list[dict[str, Any]],
    new_arg: list[dict[str, Any]],
) -> dict[str, int]:
    """Fusiona de forma idempotente en historical_podiums.json preservando datos manuales."""
    if hist_path.exists():
        data = json.loads(hist_path.read_text(encoding="utf-8"))
    else:
        data = {"club_podiums": [], "argentinos": []}

    existing_club: list[dict[str, Any]] = data.get("club_podiums") or []
    club_idx = {
        (str(e.get("season")), str(e.get("competition", "")).upper(), str(e.get("category", "")).upper()): i
        for i, e in enumerate(existing_club)
    }

    added_club = 0
    updated_club = 0
    for item in new_club:
        key = (str(item["season"]), item["competition"].upper(), item["category"].upper())
        if key in club_idx:
            # Preservar nota manual si existía
            old_note = existing_club[club_idx[key]].get("note") or ""
            if old_note and not item.get("note"):
                item["note"] = old_note
            existing_club[club_idx[key]] = item
            updated_club += 1
        else:
            existing_club.append(item)
            club_idx[key] = len(existing_club) - 1
            added_club += 1

    existing_arg: list[dict[str, Any]] = data.get("argentinos") or []
    arg_idx = {
        (str(a.get("season")), str(a.get("category", "")).upper()): i
        for i, a in enumerate(existing_arg)
    }

    added_arg = 0
    updated_arg = 0
    for item in new_arg:
        key = (str(item["season"]), item["category"].upper())
        if key in arg_idx:
            old = existing_arg[arg_idx[key]]
            # Preservar jugadores, CT, sede y nota manuales
            item["players"] = old.get("players") or item["players"]
            item["staff"] = old.get("staff") or item["staff"]
            item["venue"] = old.get("venue") or item["venue"]
            item["note"] = old.get("note") or item["note"]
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
    club_entries, arg_entries = extract_season_podiums(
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
    stats = merge_into_historical_json(hist_path, club_entries, arg_entries)
    out = export_podiums_for_frontend(BASE_DIR / "web" / "podiums.json", club_name=args.club)
    print(f"\n[OK] Actualizado {hist_path.name}: {stats}")
    print(f"[OK] Regenerado {out} ({round(out.stat().st_size / 1024, 1)} KB)")


if __name__ == "__main__":
    main()
