"""
Consultas de alto nivel sobre la base de datos (SQLite).
Provee endpoints de datos y generador de JSON para el frontend.
"""

from __future__ import annotations

import json
from pathlib import Path
import sqlite3
from typing import Any

from infrastructure.db.database import get_db_connection, DEFAULT_DB_PATH
from infrastructure.clupik.parser import classify_playoff_round, has_knockout_rounds


def get_seasons(conn: sqlite3.Connection | None = None) -> list[str]:
    """Retorna las temporadas disponibles ordenadas descendentemente."""
    c = conn or get_db_connection()
    rows = c.execute("SELECT DISTINCT season FROM tournaments ORDER BY season DESC").fetchall()
    return [r["season"] for r in rows]


def get_categories(season: str | None = None, conn: sqlite3.Connection | None = None) -> list[str]:
    """Retorna las categorías disponibles, opcionalmente filtradas por temporada."""
    c = conn or get_db_connection()
    if season:
        rows = c.execute(
            "SELECT DISTINCT category FROM tournaments WHERE season = ? ORDER BY category",
            (season,),
        ).fetchall()
    else:
        rows = c.execute("SELECT DISTINCT category FROM tournaments ORDER BY category").fetchall()
    return [r["category"] for r in rows if r["category"]]


def get_tournaments_list(
    season: str | None = None,
    category: str | None = None,
    conn: sqlite3.Connection | None = None,
) -> list[dict[str, Any]]:
    c = conn or get_db_connection()
    query = """
    SELECT t.id, t.clupik_id, t.name, t.season, t.category, t.edition, t.status,
           COUNT(DISTINCT p.id) as total_phases,
           COUNT(DISTINCT m.id) as total_matches
    FROM tournaments t
    LEFT JOIN phases p ON p.tournament_id = t.id
    LEFT JOIN matches m ON m.tournament_id = t.id
    WHERE (t.season = ? OR ? IS NULL)
      AND (t.category = ? OR ? IS NULL)
    GROUP BY t.id
    ORDER BY t.season DESC, t.category ASC, t.edition ASC
    """
    rows = c.execute(query, (season, season, category, category)).fetchall()
    return [dict(r) for r in rows]


def get_tournament_full_detail(tournament_id: int, conn: sqlite3.Connection | None = None) -> dict[str, Any] | None:
    c = conn or get_db_connection()
    t_row = c.execute("SELECT * FROM tournaments WHERE id = ? OR clupik_id = ?", (tournament_id, tournament_id)).fetchone()
    if not t_row:
        return None

    db_t_id = t_row["id"]
    t_dict = dict(t_row)

    # Obtener fases
    phases_rows = c.execute(
        "SELECT * FROM phases WHERE tournament_id = ? ORDER BY id ASC", (db_t_id,)
    ).fetchall()

    phases_data = []
    for p in phases_rows:
        p_dict = dict(p)
        phase_id = p["id"]

        # Tabla de posiciones
        standings_rows = c.execute(
            """
            SELECT s.*, c.name as club_name, c.clupik_id as club_clupik_id
            FROM standings s
            JOIN clubs c ON c.id = s.club_id
            WHERE s.phase_id = ?
            ORDER BY s.position ASC
            """,
            (phase_id,),
        ).fetchall()
        p_dict["standings"] = [dict(s) for s in standings_rows]

        # Partidos
        matches_rows = c.execute(
            """
            SELECT m.*,
                   hc.name as home_club_name,
                   ac.name as away_club_name
            FROM matches m
            JOIN clubs hc ON hc.id = m.home_club_id
            JOIN clubs ac ON ac.id = m.away_club_id
            WHERE m.phase_id = ?
            ORDER BY m.scheduled_at ASC, m.id ASC
            """,
            (phase_id,),
        ).fetchall()
        p_dict["matches"] = [dict(m) for m in matches_rows]

        # Determinar si es fase de playoff / eliminatorias reales (no Copas todos-contra-todos por Jornadas)
        has_bracket_data = bool(p_dict.get("bracket_data"))
        has_ko_matches = has_knockout_rounds(p_dict["matches"])
        is_playoff = has_bracket_data or has_ko_matches
        p_dict["is_playoff"] = is_playoff

        if is_playoff:
            def _get_round_sort(r_name: str) -> int:
                r_lower = (r_name or "").lower().strip()
                if "32" in r_lower:
                    return 5
                if "16" in r_lower or "diecis" in r_lower:
                    return 10
                if "octav" in r_lower:
                    return 20
                if "cuart" in r_lower and "puesto" not in r_lower:
                    return 30
                if "semi" in r_lower:
                    return 40
                # Tercer y cuarto puesto: después de semifinal (40) y antes de final (50)
                if any(k in r_lower for k in ["tercer", "tercero", "3er", "3°", "3º", "3ro", "bronce", "cuarto puesto", "4to puesto", "4° puesto", "4º puesto"]):
                    return 45
                if "final" in r_lower:
                    return 50
                if "5" in r_lower or "quinto" in r_lower:
                    return 60
                if "7" in r_lower or "sept" in r_lower or "sépt" in r_lower:
                    return 70
                if "9" in r_lower or "noveno" in r_lower:
                    return 80
                if "11" in r_lower:
                    return 85
                if "13" in r_lower:
                    return 90
                if "15" in r_lower:
                    return 95
                return 99

            bracket_obj = None
            if p_dict.get("bracket_data"):
                try:
                    bracket_obj = json.loads(p_dict["bracket_data"])
                except Exception:
                    bracket_obj = None

            if bracket_obj and bracket_obj.get("rounds"):
                bracket_obj["rounds"].sort(key=lambda r: _get_round_sort(r.get("round_name", "")))
                p_dict["bracket"] = bracket_obj
            else:

                rounds_map: dict[str, dict[frozenset, dict]] = {}
                for m in p_dict["matches"]:
                    r_name = m.get("round_name") or "Eliminatoria"
                    if r_name not in rounds_map:
                        rounds_map[r_name] = {}

                    h_name = m.get("home_club_name") or "Por definir"
                    a_name = m.get("away_club_name") or "Por definir"
                    pair_key = frozenset([h_name, a_name])

                    if pair_key not in rounds_map[r_name]:
                        rounds_map[r_name][pair_key] = {
                            "bracket_label": r_name,
                            "match_id": m.get("clupik_id"),
                            "home_club": {"name": h_name, "is_winner": False},
                            "away_club": {"name": a_name, "is_winner": False},
                            "games": [],
                            "home_score": m.get("home_score"),
                            "away_score": m.get("away_score"),
                            "played": bool(m.get("played")),
                            "scheduled_at": m.get("scheduled_at"),
                            "venue": m.get("venue"),
                        }

                    entry = rounds_map[r_name][pair_key]
                    g_played = bool(m.get("played"))
                    hs = m.get("home_score")
                    as_ = m.get("away_score")
                    is_direct = entry["home_club"]["name"] == h_name
                    g_h_score = hs if is_direct else as_
                    g_a_score = as_ if is_direct else hs
                    g_h_win = (g_h_score > g_a_score) if (g_played and g_h_score is not None and g_a_score is not None) else False
                    g_a_win = (g_a_score > g_h_score) if (g_played and g_h_score is not None and g_a_score is not None) else False

                    entry["games"].append({
                        "match_id": m.get("clupik_id"),
                        "game_number": len(entry["games"]) + 1,
                        "home_score": g_h_score,
                        "away_score": g_a_score,
                        "home_winner": g_h_win,
                        "away_winner": g_a_win,
                        "played": g_played,
                    })

                sorted_round_names = sorted(rounds_map.keys(), key=_get_round_sort)
                rounds_list = []
                for r_name in sorted_round_names:
                    matchups = list(rounds_map[r_name].values())
                    for mu in matchups:
                        mu["is_series"] = len(mu["games"]) > 1
                        mu["played"] = any(g["played"] for g in mu["games"])
                        h_wins = sum(1 for g in mu["games"] if g["played"] and g["home_winner"])
                        a_wins = sum(1 for g in mu["games"] if g["played"] and g["away_winner"])
                        if h_wins >= 2 or (len(mu["games"]) == 1 and h_wins == 1):
                            mu["home_club"]["is_winner"] = True
                            mu["is_finished"] = True
                        elif a_wins >= 2 or (len(mu["games"]) == 1 and a_wins == 1):
                            mu["away_club"]["is_winner"] = True
                            mu["is_finished"] = True
                        else:
                            mu["is_finished"] = False
                    rounds_list.append({"round_name": r_name, "matches": matchups})

                p_dict["bracket"] = {"rounds": rounds_list}
        else:
            p_dict["bracket"] = None

        phases_data.append(p_dict)

    t_dict["phases"] = phases_data
    return t_dict


def get_club_summary(club_name: str = "SITAS", conn: sqlite3.Connection | None = None) -> dict[str, Any]:
    c = conn or get_db_connection()
    # Estadísticas globales de posiciones
    standing_stats = c.execute(
        """
        SELECT
            COUNT(DISTINCT s.tournament_id) as tournaments_played,
            SUM(s.played) as total_pj,
            SUM(s.won) as total_pg,
            SUM(s.lost) as total_pp,
            SUM(s.points) as total_pts,
            SUM(s.goals_for) as total_gf,
            SUM(s.goals_against) as total_gc,
            SUM(s.goal_diff) as total_diff
        FROM standings s
        JOIN clubs c ON c.id = s.club_id
        WHERE c.name LIKE ?
        """,
        (f"%{club_name}%",),
    ).fetchone()

    # Partidos recientes
    recent_matches = c.execute(
        """
        SELECT m.*,
               t.season, t.category, t.edition,
               p.name as phase_name,
               hc.name as home_name,
               ac.name as away_name
        FROM matches m
        JOIN tournaments t ON t.id = m.tournament_id
        LEFT JOIN phases p ON p.id = m.phase_id
        JOIN clubs hc ON hc.id = m.home_club_id
        JOIN clubs ac ON ac.id = m.away_club_id
        WHERE hc.name LIKE ? OR ac.name LIKE ?
        ORDER BY m.scheduled_at DESC, m.id DESC
        LIMIT 20
        """,
        (f"%{club_name}%", f"%{club_name}%"),
    ).fetchall()

    return {
        "club": club_name,
        "stats": dict(standing_stats) if standing_stats else {},
        "recent_matches": [dict(m) for m in recent_matches],
    }


def export_data_for_frontend(
    output_path: Path | str = "web_data.json",
    club_name: str = "SITAS",
    conn: sqlite3.Connection | None = None,
) -> Path:
    """
    Genera un archivo JSON optimizado para que el Frontend lo consuma directamente
    con 0 tokens y carga instantánea.
    """
    c = conn or get_db_connection()
    seasons = get_seasons(c)
    tournaments = get_tournaments_list(conn=c)

    tournaments_detailed = []
    for t in tournaments:
        detail = get_tournament_full_detail(t["id"], conn=c)
        if detail:
            tournaments_detailed.append(detail)

    club_summary = get_club_summary(club_name, conn=c)

    payload = {
        "target_club": club_name,
        "seasons": seasons,
        "categories": get_categories(conn=c),
        "tournaments": tournaments_detailed,
        "club_summary": club_summary,
    }

    out_file = Path(output_path)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    return out_file


def export_upcoming_for_frontend(
    output_path: Path | str = "web/upcoming.json",
    conn: sqlite3.Connection | None = None,
) -> Path:
    """
    Genera un archivo JSON estático con los próximos partidos para GitHub Pages.
    """
    c = conn or get_db_connection()
    matches = get_upcoming_matches(sitas_only=False, conn=c)
    payload = {
        "count": len(matches),
        "matches": matches,
    }
    out_file = Path(output_path)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    return out_file


def export_posts_for_frontend(
    output_path: Path | str = "web/posts.json",
    limit: int = 50,
    conn: sqlite3.Connection | None = None,
) -> Path:
    """
    Genera un archivo JSON estático con las publicaciones del blog para GitHub Pages.
    """
    c = conn or get_db_connection()
    posts = get_posts(limit=limit, published_only=True, conn=c)
    payload = {
        "success": True,
        "count": len(posts),
        "posts": posts,
    }
    out_file = Path(output_path)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    return out_file


def export_carousel_for_frontend(
    output_path: Path | str = "web/carousel.json",
    conn: sqlite3.Connection | None = None,
) -> Path:
    """
    Genera un archivo JSON estático con las fotos activas del carrusel para GitHub Pages.
    """
    c = conn or get_db_connection()
    photos = get_carousel_photos(active_only=True, conn=c)
    payload = {
        "success": True,
        "count": len(photos),
        "photos": photos,
    }
    out_file = Path(output_path)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    return out_file


def _format_round_label(round_name: str) -> str:
    r = (round_name or "").strip()
    kind, param = classify_playoff_round(r)
    if kind == "final":
        return "Final"
    if kind == "third_place":
        return "3° Puesto"
    if kind == "placement":
        return f"{param}° Puesto"
    if kind == "semifinal":
        return "Semifinal"
    if kind == "quarterfinal":
        return "Cuartos de final"
    return r or "Eliminatoria"


def _find_team_last_bracket_match(phase: dict[str, Any], club_name: str) -> dict[str, Any] | None:
    """Encuentra el cruce de instancia más alta de `club_name` en el cuadro de una fase."""
    br = phase.get("bracket")
    if not br or not br.get("rounds"):
        return None

    target_upper = club_name.strip().upper()
    stage_order = {
        "final": 100,
        "third_place": 95,
        "placement": 90,
        "semifinal": 60,
        "quarterfinal": 40,
        "early": 20,
        "other": 10,
    }

    best: tuple[int, dict[str, Any]] | None = None
    for r in br.get("rounds", []):
        r_name = r.get("round_name") or ""
        kind, _ = classify_playoff_round(r_name)
        prio = stage_order.get(kind, 10)
        for mu in r.get("matches", []):
            hc = mu.get("home_club") or {}
            ac = mu.get("away_club") or {}
            hn = (hc.get("name") or "").strip()
            an = (ac.get("name") or "").strip()
            if hn.upper() == target_upper or an.upper() == target_upper:
                is_home = hn.upper() == target_upper
                opponent = an if is_home else hn
                games = mu.get("games") or []
                played_games = [g for g in games if g.get("played") and g.get("home_score") is not None and g.get("away_score") is not None]
                is_series = len(games) > 1

                my_wins = 0
                opp_wins = 0
                last_my_score = None
                last_opp_score = None
                for g in played_games:
                    hs, as_ = g["home_score"], g["away_score"]
                    ms, os_ = (hs, as_) if is_home else (as_, hs)
                    last_my_score, last_opp_score = ms, os_
                    if ms > os_:
                        my_wins += 1
                    elif os_ > ms:
                        opp_wins += 1

                is_finished = bool(mu.get("is_finished"))
                if not is_finished:
                    if hc.get("is_winner") or ac.get("is_winner") or mu.get("series_winner") in ("home", "away"):
                        is_finished = True
                    elif not is_series and len(played_games) == 1:
                        is_finished = True

                info = {
                    "round_name": r_name,
                    "round_label": _format_round_label(r_name),
                    "round_kind": kind,
                    "opponent": opponent,
                    "is_series": is_series,
                    "is_finished": is_finished,
                    "played": len(played_games) > 0,
                    "my_wins": my_wins,
                    "opp_wins": opp_wins,
                    "my_score": last_my_score,
                    "opp_score": last_opp_score,
                }
                if best is None or prio >= best[0]:
                    best = (prio, info)

    return best[1] if best else None


def _format_bracket_detail(info: dict[str, Any]) -> str:
    label = info["round_label"]
    opp = info["opponent"]
    if not info["played"]:
        return f"{label} vs {opp} (resultado pendiente)"
    if not info["is_finished"]:
        return f"{label} en curso ({info['my_wins']}-{info['opp_wins']}) vs {opp}"
    if info["is_series"]:
        return f"{label} {info['my_wins']}-{info['opp_wins']} vs {opp}"
    return f"{label} {info['my_score']}-{info['opp_score']} vs {opp}"


def _pretty_cup_name(phase_name: str, is_national: bool = False) -> str:
    u = (phase_name or "").upper()
    if "POSICIONES FINALES" in u:
        return "Posiciones Finales"
    if "ORO" in u:
        return "Copa de Oro"
    if "PLATA" in u:
        return "Copa de Plata"
    if "BRONCE" in u:
        return "Copa de Bronce"
    if "FASE REGULAR" in u:
        return "Fase Regular"
    if is_national:
        return "Playoff Nacional"
    return (phase_name or "").title()


def build_podiums_payload(
    club_name: str = "SITAS",
    conn: sqlite3.Connection | None = None,
    historical_path: Path | str | None = None,
) -> dict[str, Any]:
    """
    Construye el dataset consolidado para la sección 'Podios Históricos':
      - `club_podiums`: resultados de SITAS en Apertura, Clausura, Clasificatorio,
        Ligas Nacionales y Liga Federal (EXCLUYE Argentinos de Selección y Sub 10).
      - `argentinos`: subsección de Campeonatos Argentinos (Selección Capital Federal)
        combinando resultados de DB con los convocados de SITAS desde historical_podiums.json.
    """
    c = conn or get_db_connection()
    base_dir = Path(__file__).resolve().parents[2]
    hist_file = Path(historical_path) if historical_path else (base_dir / "historical_podiums.json")

    manual_data: dict[str, Any] = {"club_podiums": [], "argentinos": []}
    if hist_file.exists():
        try:
            manual_data = json.loads(hist_file.read_text(encoding="utf-8"))
        except Exception:
            manual_data = {"club_podiums": [], "argentinos": []}

    tournaments = get_tournaments_list(conn=c)
    club_entries: list[dict[str, Any]] = []
    argentino_auto_map: dict[tuple[str, str], dict[str, Any]] = {}

    target_upper = club_name.strip().upper()

    for t_meta in tournaments:
        t = get_tournament_full_detail(t_meta["id"], conn=c)
        if not t:
            continue

        season = str(t.get("season") or "2026")
        cat = (t.get("category") or "").strip()
        cat_upper = cat.upper()
        edition = (t.get("edition") or "").strip()
        ed_upper = edition.upper()
        t_name_upper = (t.get("name") or "").upper()
        phases = t.get("phases") or []

        # 1. Excluir Sub 10 (categoría formativa/recreativa sin tabla competitiva)
        if cat_upper == "SUB 10" or cat_upper.startswith("SUB 10 "):
            continue

        # 2. Campeonatos Argentinos -> van exclusivamente a la subsección `argentinos`
        if "ARGENTINO" in cat_upper or "ARGENTINO" in t_name_upper:
            clean_cat = cat_upper.replace("ARGENTINO", "").strip()
            # Buscar la fase de definición de Capital
            cap_phase = None
            cap_standing = None
            for p in phases:
                if p.get("is_playoff"):
                    st = next((s for s in p.get("standings", []) if "CAPITAL" in (s.get("club_name") or "").upper()), None)
                    if st:
                        cap_phase = p
                        cap_standing = st
                        break

            status = "finalizado"
            position = cap_standing["position"] if cap_standing else None
            final_detail = ""
            if cap_phase and cap_standing:
                br_info = _find_team_last_bracket_match(cap_phase, cap_standing["club_name"])
                if br_info:
                    final_detail = _format_bracket_detail(br_info)
                    if not br_info["played"]:
                        status = "pendiente"
                        position = None
                    elif not br_info["is_finished"]:
                        status = "en_curso"
                        position = None

            argentino_auto_map[(season, clean_cat)] = {
                "season": season,
                "category": clean_cat,
                "tournament_id": t["id"],
                "position": position,
                "status": status,
                "final_detail": final_detail,
                "venue": "",
                "players": [],
                "staff": [],
                "note": "",
            }
            continue

        # 3. Torneos del Club (Metropolitanos + Ligas Nacionales / Federal)
        is_liga_fed = "LIGA FEDERAL" in cat_upper or "LIGA FEDERAL" in t_name_upper
        is_liga_nac = "LIGA NACIONAL" in cat_upper or "LIGA NACIONAL" in t_name_upper
        is_national = is_liga_fed or is_liga_nac

        if is_liga_fed:
            scope = "NACIONAL"
            competition = "Liga Federal"
            comp_group = "LIGAS"
            display_category = cat.replace("LIGA FEDERAL", "").strip().title() or cat
        elif is_liga_nac:
            scope = "NACIONAL"
            competition = "Liga Nacional"
            comp_group = "LIGAS"
            display_category = cat.replace("LIGA NACIONAL", "").strip().title() or cat
        elif "CLAUSURA" in ed_upper:
            scope = "METRO"
            competition = "Clausura"
            comp_group = "CLAUSURA"
            display_category = cat
        elif "APERTURA" in ed_upper:
            scope = "METRO"
            competition = "Apertura"
            comp_group = "APERTURA"
            display_category = cat
        elif "CLASIFICATORIO" in ed_upper:
            scope = "METRO"
            competition = "Clasificatorio"
            comp_group = "CLASIFICATORIO"
            display_category = cat
        else:
            scope = "METRO"
            competition = edition or "Torneo"
            comp_group = "OTROS"
            display_category = cat

        # Detectar todos los equipos de SITAS en este torneo (ej. SITAS y SITAS B)
        sitas_teams: list[str] = []
        for p in phases:
            for s in p.get("standings", []):
                cn = (s.get("club_name") or "").strip()
                if target_upper in cn.upper() and cn not in sitas_teams:
                    sitas_teams.append(cn)

        for team_name in sitas_teams:
            # Buscar todas las fases donde aparece este equipo
            team_phases: list[tuple[dict[str, Any], dict[str, Any]]] = []
            for p in phases:
                st = next((s for s in p.get("standings", []) if (s.get("club_name") or "").strip() == team_name), None)
                if st:
                    team_phases.append((p, st))

            if not team_phases:
                continue

            # Elegir la fase decisiva del equipo
            chosen_phase = None
            chosen_st = None
            extra_detail_phase = None

            pos_finales = next(((p, st) for p, st in team_phases if "POSICIONES FINALES" in (p.get("name") or "").upper()), None)
            if pos_finales:
                chosen_phase, chosen_st = pos_finales
                # Buscar también su último playoff para el detalle del partido final
                playoff_tps = [(p, st) for p, st in team_phases if p.get("is_playoff")]
                if playoff_tps:
                    extra_detail_phase = playoff_tps[-1][0]
            else:
                # Separar fases finales/copas de fase regular/zonas
                cup_or_po = [
                    (p, st)
                    for p, st in team_phases
                    if p.get("is_playoff")
                    or any(w in (p.get("name") or "").upper() for w in ["COPA", "PLAYOFF", "PUESTO"])
                ]
                if cup_or_po:
                    # Si jugó en una fase secundaria (5°-8°, Copa de Plata, Copa de Bronce)
                    # porque quedó afuera en Cuartos de Copa de Oro / 1°-4°, priorizar la fase secundaria final
                    secondary = [
                        (p, st)
                        for p, st in cup_or_po
                        if any(w in (p.get("name") or "").upper() for w in ["PLATA", "BRONCE", "5°", "5º", "9°", "9º", "13°", "13º"])
                    ]
                    primary = [
                        (p, st)
                        for p, st in cup_or_po
                        if (p, st) not in secondary
                    ]
                    if primary and secondary:
                        p_prim, st_prim = primary[0]
                        if st_prim["position"] <= 4:
                            chosen_phase, chosen_st = p_prim, st_prim
                        else:
                            chosen_phase, chosen_st = secondary[-1]
                    elif primary:
                        chosen_phase, chosen_st = primary[-1]
                    else:
                        chosen_phase, chosen_st = secondary[-1]
                else:
                    chosen_phase, chosen_st = team_phases[-1]

            phase_name = chosen_phase.get("name") or ""
            phase_upper = phase_name.upper()
            cup_label = _pretty_cup_name(phase_name, is_national=is_national)
            is_secondary_cup = any(w in phase_upper for w in ["PLATA", "BRONCE", "5°", "5º", "9°", "9º", "13°", "13º"])

            status = "finalizado"
            position: int | None = chosen_st["position"]
            partial_position: int | None = None
            detail = ""

            detail_phase = extra_detail_phase or chosen_phase
            if detail_phase.get("is_playoff") and detail_phase.get("bracket"):
                br_info = _find_team_last_bracket_match(detail_phase, team_name)
                if br_info:
                    detail = _format_bracket_detail(br_info)
                    if not br_info["is_finished"] and not pos_finales:
                        status = "en_curso"
                        partial_position = position
                        position = None
                else:
                    detail = f"{chosen_st['won']} PG - {chosen_st['lost']} PP"
            else:
                # Fase todos contra todos (ej. Sub 12 o Copa de Plata/Bronce por Jornadas)
                p_matches = [
                    m for m in (chosen_phase.get("matches") or [])
                    if "descansa" not in (m.get("home_club_name") or "").lower()
                    and "descansa" not in (m.get("away_club_name") or "").lower()
                ]
                all_played = len(p_matches) > 0 and all(m.get("played") for m in p_matches)
                t_status_lower = (t.get("status") or "").lower()
                if not all_played and "final" not in t_status_lower:
                    status = "en_curso"
                    partial_position = position
                    position = None
                    detail = f"{chosen_st['won']} PG - {chosen_st['lost']} PP (en curso)"
                else:
                    detail = f"{chosen_st['won']} PG - {chosen_st['lost']} PP"

            # Un podio principal cuenta en el medallero general (excluye Copas de Plata/Bronce
            # y torneos aún en curso).
            is_main_podium = (
                status == "finalizado"
                and position in (1, 2, 3)
                and not is_secondary_cup
            )

            # Si es un segundo equipo (ej. SITAS B), distinguir el nombre en la categoría
            entry_cat = display_category
            if team_name.upper().endswith(" B") and not entry_cat.upper().endswith(" B"):
                entry_cat = f"{display_category} ({team_name})"

            club_entries.append(
                {
                    "id": f"auto-{t['id']}-{team_name.lower().replace(' ', '-')}",
                    "source": "auto",
                    "tournament_id": t["id"],
                    "season": season,
                    "scope": scope,
                    "competition": competition,
                    "competition_group": comp_group,
                    "category": entry_cat,
                    "raw_category": cat,
                    "team": team_name,
                    "cup": cup_label,
                    "is_secondary_cup": is_secondary_cup,
                    "position": position,
                    "partial_position": partial_position,
                    "status": status,
                    "detail": detail,
                    "is_main_podium": is_main_podium,
                    "note": "",
                }
            )

    # 4. Combinar `club_podiums` manuales (años anteriores u overrides)
    manual_club = manual_data.get("club_podiums") or []
    club_by_key = {
        (e["season"], e["competition"].upper(), e["category"].upper()): idx
        for idx, e in enumerate(club_entries)
    }
    for m_idx, m_item in enumerate(manual_club):
        if not isinstance(m_item, dict) or not m_item.get("season") or not m_item.get("category"):
            continue
        m_season = str(m_item["season"])
        m_comp = str(m_item.get("competition") or "Torneo")
        m_cat = str(m_item["category"])
        m_scope = str(m_item.get("scope") or ("NACIONAL" if "LIGA" in m_comp.upper() else "METRO")).upper()
        m_comp_u = m_comp.upper()
        if m_scope == "NACIONAL":
            m_group = "LIGAS"
        elif "CLAUSURA" in m_comp_u:
            m_group = "CLAUSURA"
        elif "APERTURA" in m_comp_u:
            m_group = "APERTURA"
        elif "CLASIFICATORIO" in m_comp_u:
            m_group = "CLASIFICATORIO"
        elif "TRANSICI" in m_comp_u:
            m_group = "TRANSICION"
        elif "ANUAL" in m_comp_u:
            m_group = "ANUAL"
        elif "BEACH" in m_comp_u:
            m_group = "BEACH"
        else:
            m_group = "OTROS"
        m_cup = m_item.get("cup") or ""
        m_is_sec = any(w in m_cup.upper() for w in ["PLATA", "BRONCE", "5°", "5º", "9°", "9º", "13°", "13º"])
        m_pos = m_item.get("position")
        m_status = m_item.get("status") or "finalizado"
        m_is_main = m_item.get("is_main_podium")
        if m_is_main is None:
            m_is_main = m_status == "finalizado" and m_pos in (1, 2, 3) and not m_is_sec

        merged_entry = {
            "id": f"manual-{m_season}-{m_idx}",
            "source": "manual",
            "tournament_id": None,
            "season": m_season,
            "scope": m_scope,
            "competition": m_comp,
            "competition_group": m_group,
            "category": m_cat,
            "raw_category": m_cat,
            "team": m_item.get("team") or club_name,
            "cup": m_cup,
            "is_secondary_cup": m_is_sec,
            "position": m_pos,
            "partial_position": None,
            "status": m_status,
            "detail": m_item.get("detail") or "",
            "is_main_podium": bool(m_is_main),
            "note": m_item.get("note") or "",
        }
        key = (m_season, m_comp.upper(), m_cat.upper())
        if key in club_by_key:
            # Override del registro automático manteniendo tournament_id si existía
            merged_entry["tournament_id"] = club_entries[club_by_key[key]].get("tournament_id")
            club_entries[club_by_key[key]] = merged_entry
        else:
            club_entries.append(merged_entry)

    # Ordenar club_entries: temporada desc, competencia, categoría, puesto asc
    comp_order = {
        "LIGAS": 1,
        "CLAUSURA": 2,
        "APERTURA": 3,
        "ANUAL": 4,
        "TRANSICION": 5,
        "CLASIFICATORIO": 6,
        "BEACH": 7,
        "OTROS": 8,
    }
    cat_order = [
        "MAYORES FEMENINA",
        "PRIMERA A",
        "PRIMERA B",
        "PRIMERA MASCULINO",
        "SUB 20",
        "SUB 17",
        "SUB 17 FLEX",
        "SUB 14",
        "SUB 14 FLEX",
        "SUB 12",
        "MAXI 30",
    ]

    def _cat_rank(c_str: str) -> int:
        cu = (c_str or "").upper()
        for idx, pref in enumerate(cat_order):
            if cu == pref:
                return idx * 2
        for idx, pref in enumerate(cat_order):
            if cu.startswith(pref + " ("):
                return idx * 2 + 1
        return 999

    club_entries.sort(
        key=lambda e: (
            -int(e["season"]) if str(e["season"]).isdigit() else 0,
            comp_order.get(e["competition_group"], 9),
            _cat_rank(e["category"]),
            e["position"] if e["position"] is not None else 50,
            e["category"],
        )
    )

    # 5. Combinar `argentinos` (DB auto + manual players/staff/overrides + años históricos)
    argentinos_list: list[dict[str, Any]] = []
    seen_arg_keys: set[tuple[str, str]] = set()

    for m_arg in manual_data.get("argentinos") or []:
        if not isinstance(m_arg, dict) or not m_arg.get("season") or not m_arg.get("category"):
            continue
        a_season = str(m_arg["season"])
        a_cat = str(m_arg["category"]).strip().upper()
        key = (a_season, a_cat)
        seen_arg_keys.add(key)

        auto = argentino_auto_map.get(key)
        pos = m_arg.get("position") if m_arg.get("position") is not None else (auto["position"] if auto else None)
        final_det = m_arg.get("final_detail") if m_arg.get("final_detail") else (auto["final_detail"] if auto else "")
        if m_arg.get("position") is not None:
            a_status = m_arg.get("status") or "finalizado"
        else:
            a_status = auto["status"] if auto else (m_arg.get("status") or "finalizado")

        argentinos_list.append(
            {
                "season": a_season,
                "category": a_cat,
                "tournament_id": auto["tournament_id"] if auto else None,
                "position": pos,
                "status": a_status,
                "final_detail": final_det,
                "venue": m_arg.get("venue") or "",
                "players": m_arg.get("players") or [],
                "staff": m_arg.get("staff") or [],
                "note": m_arg.get("note") or "",
            }
        )

    for key, auto in argentino_auto_map.items():
        if key not in seen_arg_keys:
            argentinos_list.append(auto)

    arg_cat_order = {"MAYORES FEMENINO": 1, "MAYORES MASCULINO": 2, "SUB 17": 3, "SUB 14": 4}
    argentinos_list.sort(
        key=lambda a: (
            -int(a["season"]) if str(a["season"]).isdigit() else 0,
            arg_cat_order.get(a["category"].upper(), 99),
            a["category"],
        )
    )

    seasons_available = sorted(
        {str(e["season"]) for e in club_entries} | {str(a["season"]) for a in argentinos_list},
        reverse=True,
    )

    return {
        "club": club_name,
        "seasons": seasons_available,
        "club_podiums": club_entries,
        "argentinos": argentinos_list,
    }


def export_podiums_for_frontend(
    output_path: Path | str = "web/podiums.json",
    club_name: str = "SITAS",
    conn: sqlite3.Connection | None = None,
) -> Path:
    """
    Genera web/podiums.json combinando resultados de la DB + historical_podiums.json.
    """
    c = conn or get_db_connection()
    payload = build_podiums_payload(club_name=club_name, conn=c)
    out_file = Path(output_path)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    return out_file


def export_all_static_data(
    web_dir: Path | str = "web",
    club_name: str = "SITAS",
    conn: sqlite3.Connection | None = None,
) -> dict[str, Path]:
    """
    Exporta todo el dataset estático (data.json, upcoming.json, posts.json, carousel.json, podiums.json)
    para despliegue directo en GitHub Pages sin necesidad de backend en vivo.
    """
    base_web = Path(web_dir)
    c = conn or get_db_connection()
    return {
        "data": export_data_for_frontend(base_web / "data.json", club_name=club_name, conn=c),
        "podiums": export_podiums_for_frontend(base_web / "podiums.json", club_name=club_name, conn=c),
        "upcoming": export_upcoming_for_frontend(base_web / "upcoming.json", conn=c),
        "posts": export_posts_for_frontend(base_web / "posts.json", conn=c),
        "carousel": export_carousel_for_frontend(base_web / "carousel.json", conn=c),
    }



# ==========================================
# Autenticación y Usuarios
# ==========================================
def seed_default_admin(conn: sqlite3.Connection | None = None) -> None:
    """Crea el usuario admin por defecto si no existe."""
    from werkzeug.security import generate_password_hash
    c = conn or get_db_connection()
    row = c.execute("SELECT id FROM users WHERE username = 'admin'").fetchone()
    if not row:
        import os
        default_pwd = os.environ.get("ADMIN_PASSWORD", "sitas2026")
        pw_hash = generate_password_hash(default_pwd)
        c.execute(
            "INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)",
            ("admin", pw_hash, "admin"),
        )
        if conn is None:
            c.commit()


def verify_user(username: str, password: str, conn: sqlite3.Connection | None = None) -> dict[str, Any] | None:
    """Verifica credenciales de usuario."""
    from werkzeug.security import check_password_hash
    c = conn or get_db_connection()
    row = c.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
    if row and check_password_hash(row["password_hash"], password):
        return {"id": row["id"], "username": row["username"], "role": row["role"]}
    return None


def get_user_by_id(user_id: int, conn: sqlite3.Connection | None = None) -> dict[str, Any] | None:
    c = conn or get_db_connection()
    row = c.execute("SELECT id, username, role, created_at FROM users WHERE id = ?", (user_id,)).fetchone()
    return dict(row) if row else None


# ==========================================
# Módulo de Noticias / Blog
# ==========================================
def get_posts(limit: int = 50, published_only: bool = True, conn: sqlite3.Connection | None = None) -> list[dict[str, Any]]:
    c = conn or get_db_connection()
    query = """
    SELECT p.*, u.username as author_name
    FROM posts p
    LEFT JOIN users u ON u.id = p.author_id
    """
    if published_only:
        query += " WHERE p.published = 1"
    query += " ORDER BY p.published_at DESC, p.id DESC LIMIT ?"
    rows = c.execute(query, (limit,)).fetchall()
    return [dict(r) for r in rows]


def get_post_by_id(post_id: int, conn: sqlite3.Connection | None = None) -> dict[str, Any] | None:
    c = conn or get_db_connection()
    row = c.execute(
        """
        SELECT p.*, u.username as author_name
        FROM posts p
        LEFT JOIN users u ON u.id = p.author_id
        WHERE p.id = ?
        """,
        (post_id,),
    ).fetchone()
    return dict(row) if row else None


def create_post(
    title: str,
    content: str,
    category: str = "General",
    summary: str | None = None,
    image_url: str | None = None,
    author_id: int | None = None,
    published: bool = True,
    conn: sqlite3.Connection | None = None,
) -> int:
    c = conn or get_db_connection()
    cur = c.execute(
        """
        INSERT INTO posts (title, category, summary, content, image_url, author_id, published)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (title, category, summary, content, image_url, author_id, 1 if published else 0),
    )
    if conn is None:
        c.commit()
    return cur.lastrowid


def delete_post(post_id: int, conn: sqlite3.Connection | None = None) -> bool:

    c = conn or get_db_connection()
    c.execute("DELETE FROM posts WHERE id = ?", (post_id,))
    if conn is None:
        c.commit()
    return True


def update_post(
    post_id: int,
    title: str,
    content: str,
    category: str = "General",
    summary: str | None = None,
    image_url: str | None = None,
    published: bool = True,
    conn: sqlite3.Connection | None = None,
) -> bool:
    c = conn or get_db_connection()
    # Si image_url es None y se pasa explícitamente como None pero no queremos sobreescribir la imagen existente si no cambió,
    # verificamos:
    if image_url is not None:
        c.execute(
            """
            UPDATE posts
            SET title = ?, category = ?, summary = ?, content = ?, image_url = ?, published = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (title, category, summary, content, image_url, 1 if published else 0, post_id),
        )
    else:
        c.execute(
            """
            UPDATE posts
            SET title = ?, category = ?, summary = ?, content = ?, published = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (title, category, summary, content, 1 if published else 0, post_id),
        )
    if conn is None:
        c.commit()
    return True



# ==========================================
# Módulo de Próximos Partidos (Cronograma PDF)
# ==========================================
def save_upcoming_matches(
    matches: list[dict[str, Any]],
    batch_id: str | None = None,
    clear_previous: bool = True,
    conn: sqlite3.Connection | None = None,
) -> int:
    """Guarda los partidos importados de un cronograma PDF. Permite anexar evitando duplicados."""
    c = conn or get_db_connection()
    if clear_previous:
        c.execute("DELETE FROM upcoming_matches")

    count = 0
    for m in matches:
        if not clear_previous:
            # Evitar insertar un partido duplicado si ya existe exactamente el mismo
            existing = c.execute(
                """
                SELECT id FROM upcoming_matches
                WHERE category = ? AND match_date = ? AND time = ? AND home_team = ? AND away_team = ?
                """,
                (
                    m.get("category"),
                    m.get("match_date"),
                    m.get("time"),
                    m.get("home_team"),
                    m.get("away_team"),
                ),
            ).fetchone()
            if existing:
                continue

        c.execute(
            """
            INSERT INTO upcoming_matches (
                division, round_num, match_date, time, category,
                home_team, away_team, venue, ref1, ref2, observations,
                is_sitas, batch_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                m.get("division"),
                m.get("round_num"),
                m.get("match_date"),
                m.get("time"),
                m.get("category"),
                m.get("home_team"),
                m.get("away_team"),
                m.get("venue"),
                m.get("ref1"),
                m.get("ref2"),
                m.get("observations"),
                1 if m.get("is_sitas") else 0,
                batch_id,
            ),
        )
        count += 1

    if conn is None:
        c.commit()
    return count


def delete_upcoming_match(match_id: int, conn: sqlite3.Connection | None = None) -> bool:
    """Elimina un partido puntual del cronograma de próximos partidos."""
    c = conn or get_db_connection()
    c.execute("DELETE FROM upcoming_matches WHERE id = ?", (match_id,))
    if conn is None:
        c.commit()
    return True


def get_upcoming_matches(
    sitas_only: bool = False,
    division: str | None = None,
    conn: sqlite3.Connection | None = None,
) -> list[dict[str, Any]]:
    c = conn or get_db_connection()
    query = "SELECT * FROM upcoming_matches WHERE 1=1"
    params: list[Any] = []
    if sitas_only:
        query += " AND is_sitas = 1"
    if division:
        query += " AND division = ?"
        params.append(division)
    query += " ORDER BY substr(match_date, 7, 4) || '-' || substr(match_date, 4, 2) || '-' || substr(match_date, 1, 2) ASC, CASE WHEN length(time) = 4 AND substr(time, 2, 1) = ':' THEN '0' || time ELSE time END ASC, category ASC, id ASC"
    rows = c.execute(query, params).fetchall()
    return [dict(r) for r in rows]


def clear_upcoming_matches(conn: sqlite3.Connection | None = None) -> None:
    c = conn or get_db_connection()
    c.execute("DELETE FROM upcoming_matches")
    if conn is None:
        c.commit()



# ==========================================
# Módulo de Carrusel de Fotos
# ==========================================
def get_carousel_photos(active_only: bool = True, conn: sqlite3.Connection | None = None) -> list[dict[str, Any]]:
    c = conn or get_db_connection()
    query = "SELECT * FROM carousel_photos WHERE 1=1"
    if active_only:
        query += " AND active = 1"
    query += " ORDER BY sort_order ASC, id DESC"
    rows = c.execute(query).fetchall()
    return [dict(r) for r in rows]


def add_carousel_photo(
    image_url: str,
    title: str = "",
    subtitle: str = "",
    sort_order: int = 0,
    conn: sqlite3.Connection | None = None,
) -> int:
    c = conn or get_db_connection()
    cur = c.execute(
        """
        INSERT INTO carousel_photos (image_url, title, subtitle, sort_order, active)
        VALUES (?, ?, ?, ?, 1)
        """,
        (image_url, title.strip(), subtitle.strip(), sort_order),
    )
    if conn is None:
        c.commit()
    return cur.lastrowid


def delete_carousel_photo(photo_id: int, conn: sqlite3.Connection | None = None) -> bool:
    c = conn or get_db_connection()
    cur = c.execute("DELETE FROM carousel_photos WHERE id = ?", (photo_id,))
    if conn is None:
        c.commit()
    return cur.rowcount > 0


def update_carousel_photo(
    photo_id: int,
    title: str | None = None,
    subtitle: str | None = None,
    sort_order: int | None = None,
    active: bool | None = None,
    conn: sqlite3.Connection | None = None,
) -> bool:
    c = conn or get_db_connection()
    fields = []
    params = []
    if title is not None:
        fields.append("title = ?")
        params.append(title.strip())
    if subtitle is not None:
        fields.append("subtitle = ?")
        params.append(subtitle.strip())
    if sort_order is not None:
        fields.append("sort_order = ?")
        params.append(sort_order)
    if active is not None:
        fields.append("active = ?")
        params.append(1 if active else 0)
    if not fields:
        return False
    params.append(photo_id)
    cur = c.execute(f"UPDATE carousel_photos SET {', '.join(fields)} WHERE id = ?", params)
    if conn is None:
        c.commit()
    return cur.rowcount > 0
