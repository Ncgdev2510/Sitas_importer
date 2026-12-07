/**
 * SITAS Cestoball Dashboard - Frontend Logic
 * Carga local instantánea, 0 tokens, filtros dinámicos y estadísticas.
 * Separación clara entre Torneos Metropolitanos y Competencias Nacionales.
 */

// Utility: Escape HTML characters to prevent XSS injection
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Application State
const state = {
  data: null,
  targetClub: 'SITAS',
  currentScope: 'METRO', // 'METRO' | 'NACIONAL'
  selectedSeason: '2026',
  selectedCategory: 'PRIMERA A',
  selectedEdition: 'CLAUSURA',
  searchQuery: '',
  onlySitasMatches: true,
  selectedTournamentId: null,
  selectedPhaseIndex: 0,
  activeView: 'standings', // 'standings' | 'matches'
  theme: localStorage.getItem('sitas_theme') || 'dark',
};

// DOM Elements
const DOM = {
  themeToggle: document.getElementById('theme-toggle'),
  themeIcon: document.getElementById('theme-icon'),
  seasonSelect: document.getElementById('season-select'),
  scopeTabMetro: document.getElementById('scope-tab-metro'),
  scopeTabNacional: document.getElementById('scope-tab-nacional'),
  categoryPills: document.getElementById('category-pills'),
  searchInput: document.getElementById('search-input'),
  editionFilters: document.getElementById('edition-filters'),
  onlySitasToggle: document.getElementById('only-sitas-matches'),
  tournamentNavList: document.getElementById('tournament-nav-list'),
  tournamentCount: document.getElementById('tournament-count'),
  emptyState: document.getElementById('empty-state'),
  dashboardContent: document.getElementById('dashboard-content'),

  // KPIs
  kpiTournaments: document.getElementById('kpi-tournaments'),
  kpiPlayed: document.getElementById('kpi-played'),
  kpiWon: document.getElementById('kpi-won'),
  kpiLost: document.getElementById('kpi-lost'),
  kpiWinrate: document.getElementById('kpi-winrate'),
  kpiPoints: document.getElementById('kpi-points'),

  // Tournament Banner
  tName: document.getElementById('t-name'),
  tManager: document.getElementById('t-manager'),
  tSeasonTag: document.getElementById('t-season-tag'),
  tCategoryTag: document.getElementById('t-category-tag'),
  tEditionTag: document.getElementById('t-edition-tag'),
  tStatusTag: document.getElementById('t-status-tag'),
  sitasPosNum: document.getElementById('sitas-pos-num'),

  // Phase & Views
  phasesTabs: document.getElementById('phases-tabs'),
  viewTabStandings: document.getElementById('view-tab-standings'),
  viewTabBracket: document.getElementById('view-tab-bracket'),
  viewTabMatches: document.getElementById('view-tab-matches'),
  matchesTabCount: document.getElementById('matches-tab-count'),
  standingsContainer: document.getElementById('standings-container'),
  bracketContainer: document.getElementById('bracket-container'),
  matchesContainer: document.getElementById('matches-container'),
  standingsPhaseName: document.getElementById('standings-phase-name'),
  bracketPhaseName: document.getElementById('bracket-phase-name'),
  matchesPhaseName: document.getElementById('matches-phase-name'),
  standingsTbody: document.getElementById('standings-tbody'),
  bracketTreeViewer: document.getElementById('bracket-tree-viewer'),
  matchesList: document.getElementById('matches-list'),

  // Modal
  h2hModal: document.getElementById('h2h-modal'),
  modalClose: document.getElementById('modal-close'),
  modalRivalName: document.getElementById('modal-rival-name'),
  modalBodyContent: document.getElementById('modal-body-content'),
};

// Initialize Application
async function init() {
  applyTheme(state.theme);
  setupEventListeners();

  try {
    const res = await fetch('data.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.data = await res.json();
    state.targetClub = state.data.target_club || 'SITAS';

    populateSeasons();
    populateCategories();
    updateKPIs();
    renderTournamentsList();
  } catch (err) {
    console.error('Error al cargar datos:', err);
    try {
      const fallbackRes = await fetch('../sitas_data.json');
      const fallbackData = await fallbackRes.json();
      state.data = normalizeRawData(fallbackData);
      populateSeasons();
      populateCategories();
      updateKPIs();
      renderTournamentsList();
    } catch (fallbackErr) {
      showError('No se pudo cargar data.json. Asegúrate de generar los datos primero.');
    }
  }

  // Cargar módulos dinámicos (Próxima fecha, Podios, Carrusel, Transmisiones y Noticias)
  loadUpcomingSchedule();
  loadPodiumsSection();
  loadPhotoCarousel();
  loadStreamsSection();
  loadNewsFeed();
  setupScrollSpy();

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

// Club Logo Helper & Team Badge
function getClubLogoUrl(clubName) {
  if (!clubName) return null;
  const norm = clubName.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (norm.includes('SITAS')) {
    return 'assets/clubs/sitas.png';
  }
  if (norm.includes('NAZARENO')) return 'assets/clubs/nazareno.png';
  if (norm.includes('CENTRAL CORDOBA') || norm.includes('C.CORDOBA') || norm.includes('C. CORDOBA')) return 'assets/clubs/centralcordoba.png';
  if (norm.includes('DEPORTIVO CUYO') || norm.includes('D.CUYO') || norm.includes('D. CUYO') || norm.includes('CUYO')) return 'assets/clubs/deportivocuyo.png';
  if (norm.includes('ESTUDIANTES')) return 'assets/clubs/estudiantes.png';
  if (norm.includes('HERCULES')) return 'assets/clubs/hercules.png';
  if (norm.includes('JAIME ZAPATA') || norm.includes('J.ZAPATA') || norm.includes('J. ZAPATA')) return 'assets/clubs/jaimezapata.png';
  if (norm.includes('LEONAS')) return 'assets/clubs/leonas.png';
  if (norm.includes('SOCIAL PARQUE') || norm.includes('S.PARQUE') || norm.includes('S. PARQUE')) return 'assets/clubs/socialparque.png';
  if (norm.includes('DEFENSORES')) return 'assets/clubs/defensoresdelsud.png';
  if (norm.includes('BELGRANO')) return 'assets/clubs/belgrano.png';
  if (norm.includes('BOLIVAR')) return 'assets/clubs/bolivar.png';
  if (norm.includes('COLON')) return 'assets/clubs/colon.png';
  if (norm.includes('LIBERTAD')) return 'assets/clubs/libertad.png';
  if (norm.includes('LUZ Y FUERZA')) return 'assets/clubs/luzyfuerza.png';
  if (norm.includes('VELEZ') && !norm.includes('VELEZ A') && !norm.includes('VELEZ B')) return 'assets/clubs/velez.png';

  const slug = clubName.toLowerCase()
    .replace(/\b(cludad|cudad|cuidad)\b/g, 'ciudad')
    .replace(/\b(hacoa\]|hacoal|hacoai)\b/g, 'hacoaj')
    .replace(/\b(ballesier|ballster)\b/g, 'ballester')
    .replace(/\b(hernindez|hemandez)\b/g, 'hernandez')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
  return `assets/clubs/${slug}.png`;
}

function renderTeamBadge(clubName, externalLogoUrl = null) {
  const localUrl = getClubLogoUrl(clubName);
  if (!localUrl && !externalLogoUrl) return '';
  if (localUrl && externalLogoUrl && localUrl !== externalLogoUrl) {
    return `<img src="${escapeHtml(localUrl)}" class="team-crest-sm" alt="" referrerpolicy="no-referrer" onerror="if(this.dataset.fb){this.style.display='none';}else{this.dataset.fb='1';this.src='${escapeHtml(externalLogoUrl)}';}">`;
  }
  const finalUrl = localUrl || externalLogoUrl;
  return `<img src="${escapeHtml(finalUrl)}" class="team-crest-sm" alt="" referrerpolicy="no-referrer" onerror="this.style.display='none'">`;
}

// Check if a tournament is National (Liga Nacional, Liga Federal, or Argentino)
function isNationalTournament(t) {
  const name = (t.name || '').toUpperCase();
  const cat = (t.category || '').toUpperCase();
  return (
    name.includes('LIGA NACIONAL') ||
    name.includes('LIGA FEDERAL') ||
    name.includes('ARGENTINO') ||
    cat.includes('LIGA NACIONAL') ||
    cat.includes('LIGA FEDERAL') ||
    cat.includes('ARGENTINO')
  );
}

// Convert raw sitas_data.json if loaded as fallback
function normalizeRawData(raw) {
  const seasons = new Set();
  const categories = new Set();
  const tournaments = raw.tournaments || [];

  tournaments.forEach((t) => {
    const meta = t.tournament || {};
    if (meta.season) seasons.add(meta.season);
    if (meta.category) categories.add(meta.category);
  });

  return {
    target_club: raw.club || 'SITAS',
    seasons: Array.from(seasons),
    categories: Array.from(categories),
    tournaments: tournaments.map((t, idx) => ({
      id: idx + 1,
      clupik_id: t.tournament?.tournament_id,
      name: `${t.tournament?.season || ''} | ${t.tournament?.category || ''} | ${t.tournament?.edition || ''}`,
      season: t.tournament?.season || '2026',
      category: t.tournament?.category || '',
      edition: t.tournament?.edition || '',
      status: t.tournament?.status || 'Finalizada',
      phases: (t.phases || []).map((p) => ({
        id: p.phase?.phase_id,
        name: p.phase?.name || 'Fase',
        is_active: p.phase?.is_active || false,
        is_playoff: p.is_playoff || false,
        bracket: p.bracket || null,
        standings: (p.standings || []).map((s) => ({
          ...s,
          club_name: s.club?.name || '',
        })),
        matches: (p.matches || []).map((m) => ({
          ...m,
          home_club_name: m.home_club?.name || '',
          away_club_name: m.away_club?.name || '',
        })),
      })),
    })),
  };
}

// Populate Seasons
function populateSeasons() {
  const seasons = state.data?.seasons || ['2026'];
  DOM.seasonSelect.innerHTML = seasons
    .map((s) => `<option value="${s}" ${s === state.selectedSeason ? 'selected' : ''}>Temporada ${s}</option>`)
    .join('');
}

// Populate Categories in 2 Rows (Grid layout without horizontal scroll)
function populateCategories() {
  if (state.currentScope === 'METRO') {
    if (DOM.editionFilters) DOM.editionFilters.style.display = 'flex';

    // Fila 1: Adultas / Mayores (5 categorías)
    const row1 = ['PRIMERA A', 'PRIMERA B', 'PRIMERA MASCULINO', 'SUB 20', 'MAXI 30'];
    // Fila 2: Formativas / Juveniles (6 categorías)
    const row2 = ['SUB 17', 'SUB 17 FLEX', 'SUB 14', 'SUB 14 FLEX', 'SUB 12', 'SUB 10'];

    if (![...row1, ...row2].includes(state.selectedCategory)) {
      state.selectedCategory = 'PRIMERA A';
    }

    const renderPill = (cat) => `
      <button class="pill ${state.selectedCategory === cat ? 'active' : ''}" data-category="${cat}" role="tab" aria-selected="${state.selectedCategory === cat}">
        ${cat}
      </button>
    `;

    DOM.categoryPills.innerHTML = `
      <div class="category-grid-row category-row-1">
        ${row1.map(renderPill).join('')}
      </div>
      <div class="category-grid-row category-row-2">
        ${row2.map(renderPill).join('')}
      </div>
    `;

    renderEditionFilters();
  } else {
    // Competencias Nacionales
    if (DOM.editionFilters) DOM.editionFilters.style.display = 'none';

    const ligas = [
      { id: 'LIGA FEDERAL MAYORES FEMENINA', label: 'Liga Federal Fem', icon: 'trophy' },
      { id: 'LIGA NACIONAL MAYORES FEMENINA', label: 'Liga Nac. Mayores Fem', icon: 'trophy' },
      { id: 'LIGA NACIONAL PRIMERA MASCULINO', label: 'Liga Nac. Masc', icon: 'trophy' },
      { id: 'LIGA NACIONAL SUB 17', label: 'Liga Nac. Sub 17', icon: 'trophy' },
      { id: 'LIGA NACIONAL SUB 14', label: 'Liga Nac. Sub 14', icon: 'trophy' },
    ];

    const argentinos = [
      { id: 'ARGENTINO MAYORES FEMENINO', label: 'Argentino Mayores Fem', icon: 'flag' },
      { id: 'ARGENTINO MAYORES MASCULINO', label: 'Argentino Mayores Masc', icon: 'flag' },
      { id: 'ARGENTINO SUB 17', label: 'Argentino Sub 17', icon: 'flag' },
      { id: 'ARGENTINO SUB 14', label: 'Argentino Sub 14', icon: 'flag' },
    ];

    const allNacIds = [...ligas, ...argentinos].map((x) => x.id);
    if (!allNacIds.includes(state.selectedCategory)) {
      state.selectedCategory = 'LIGA FEDERAL MAYORES FEMENINA';
    }

    const renderNacPill = (item) => `
      <button class="pill ${state.selectedCategory === item.id ? 'active' : ''}" data-category="${item.id}" role="tab" aria-selected="${state.selectedCategory === item.id}">
        <i data-lucide="${item.icon}"></i> ${item.label}
      </button>
    `;

    DOM.categoryPills.innerHTML = `
      <div class="category-grid-row category-row-1" title="Ligas Nacionales de Clubes">
        ${ligas.map(renderNacPill).join('')}
      </div>
      <div class="category-grid-row category-row-2" title="Campeonatos Argentinos de Selecciones">
        ${argentinos.map(renderNacPill).join('')}
      </div>
    `;
  }

  if (window.lucide) window.lucide.createIcons();
  resolveActiveTournament();
}

// Dynamic Edition Filters according to available editions for current category
function renderEditionFilters() {
  if (!DOM.editionFilters || state.currentScope !== 'METRO') return;

  const tournaments = (state.data?.tournaments || []).filter(
    (t) =>
      !isNationalTournament(t) &&
      t.category === state.selectedCategory &&
      (!state.selectedSeason || t.season === state.selectedSeason)
  );

  const availableEditions = [];
  const standardOrder = ['APERTURA', 'CLASIFICATORIO', 'CLAUSURA'];

  standardOrder.forEach((edKey) => {
    const hasEd = tournaments.some((t) => {
      const ed = (t.edition || '').toUpperCase();
      const nm = (t.name || '').toUpperCase();
      return ed.includes(edKey) || nm.includes(edKey);
    });
    if (hasEd) availableEditions.push(edKey);
  });

  if (availableEditions.length === 0) {
    tournaments.forEach((t) => {
      const ed = (t.edition || '').toUpperCase().trim();
      if (ed && !availableEditions.includes(ed)) availableEditions.push(ed);
    });
  }

  // Preserve selected edition or default to CLAUSURA
  if (!availableEditions.includes(state.selectedEdition)) {
    state.selectedEdition = availableEditions.includes('CLAUSURA')
      ? 'CLAUSURA'
      : (availableEditions[availableEditions.length - 1] || 'CLAUSURA');
  }

  DOM.editionFilters.innerHTML = availableEditions
    .map((ed) => {
      const label = ed.charAt(0) + ed.slice(1).toLowerCase();
      const isActive = state.selectedEdition === ed;
      return `
        <button class="filter-btn ${isActive ? 'active' : ''}" data-edition="${ed}">
          ${label}
        </button>
      `;
    })
    .join('');
}

// Resolve and auto-select tournament (1 Category + 1 Edition = 1 Exact Tournament)
function resolveActiveTournament() {
  if (!state.data?.tournaments) return;

  let tournament = null;

  if (state.currentScope === 'METRO') {
    tournament = state.data.tournaments.find((t) => {
      if (isNationalTournament(t)) return false;
      const matchSeason = !state.selectedSeason || t.season === state.selectedSeason;
      const matchCat = t.category === state.selectedCategory;
      const ed = (t.edition || '').toUpperCase();
      const nm = (t.name || '').toUpperCase();
      const matchEd = ed.includes(state.selectedEdition) || nm.includes(state.selectedEdition);
      return matchSeason && matchCat && matchEd;
    });

    // Fallback: match by category
    if (!tournament) {
      tournament = state.data.tournaments.find((t) => {
        if (isNationalTournament(t)) return false;
        const matchSeason = !state.selectedSeason || t.season === state.selectedSeason;
        return matchSeason && t.category === state.selectedCategory;
      });
    }
  } else {
    // NACIONAL scope
    tournament = state.data.tournaments.find((t) => {
      if (!isNationalTournament(t)) return false;
      const matchSeason = !state.selectedSeason || t.season === state.selectedSeason;
      const cat = (t.category || '').toUpperCase();
      const nm = (t.name || '').toUpperCase();
      const sel = (state.selectedCategory || '').toUpperCase();
      return matchSeason && (cat.includes(sel) || nm.includes(sel) || sel.includes(cat));
    });

    if (!tournament) {
      tournament = state.data.tournaments.find(isNationalTournament);
    }
  }

  if (tournament) {
    selectTournament(tournament.id);
  } else {
    if (DOM.emptyState) DOM.emptyState.style.display = 'flex';
    if (DOM.dashboardContent) DOM.dashboardContent.style.display = 'none';
  }
}

// Alias for backwards compatibility
const renderTournamentsList = resolveActiveTournament;

// Select a Tournament & Render Full-Width Dashboard
function selectTournament(tournamentId) {
  state.selectedTournamentId = tournamentId;
  state.selectedPhaseIndex = 0;

  const tournament = state.data.tournaments.find((t) => t.id === tournamentId);
  if (!tournament) return;

  DOM.emptyState.style.display = 'none';
  DOM.dashboardContent.style.display = 'block';

  // Update Banner
  DOM.tName.textContent = tournament.category ? `${tournament.category} ${tournament.edition && !tournament.edition.includes('Federación') ? '— ' + tournament.edition : ''}` : tournament.name;
  DOM.tManager.textContent = isNationalTournament(tournament)
    ? 'Confederación Argentina de Cestoball (CADC)'
    : (tournament.name || 'Federación de Cestoball de Capital Federal');

  DOM.tSeasonTag.textContent = tournament.season;
  DOM.tCategoryTag.textContent = tournament.category || 'Categoría';
  DOM.tEditionTag.textContent = isNationalTournament(tournament) ? 'Nacional' : (tournament.edition || 'Torneo');

  const statusText = tournament.status || 'Finalizada';
  const isFinished = statusText.toLowerCase().includes('final');
  DOM.tStatusTag.textContent = statusText;
  DOM.tStatusTag.className = `tag ${isFinished ? 'tag-status-finished' : 'tag-status-live'}`;

  renderPhases(tournament);
  renderPhaseData(tournament);
}

// Render Phase Tabs
function renderPhases(tournament) {
  const phases = tournament.phases || [];
  DOM.phasesTabs.innerHTML = phases
    .map((p, idx) => {
      let icon = '';
      const nameUpper = (p.name || '').toUpperCase();
      if (nameUpper.includes('ORO')) icon = '🏆 ';
      else if (nameUpper.includes('PLATA')) icon = '🥈 ';
      else if (nameUpper.includes('BRONCE')) icon = '🥉 ';
      else if (nameUpper.includes('COPA')) icon = '🛡️ ';
      else if (nameUpper.includes('POSICIONES FINALES')) icon = '🏅 ';

      return `
        <button class="phase-tab ${idx === state.selectedPhaseIndex ? 'active' : ''}" data-phase-idx="${idx}" role="tab">
          ${icon}${p.name}
        </button>
      `;
    })
    .join('');
}

// Switch between Standings, Bracket, and Matches views
function switchPhaseView(viewName) {
  state.activeView = viewName;
  if (DOM.viewTabStandings) DOM.viewTabStandings.classList.toggle('active', viewName === 'standings');
  if (DOM.viewTabBracket) DOM.viewTabBracket.classList.toggle('active', viewName === 'bracket');
  if (DOM.viewTabMatches) DOM.viewTabMatches.classList.toggle('active', viewName === 'matches');

  if (DOM.standingsContainer) DOM.standingsContainer.style.display = viewName === 'standings' ? 'block' : 'none';
  if (DOM.bracketContainer) DOM.bracketContainer.style.display = viewName === 'bracket' ? 'block' : 'none';
  if (DOM.matchesContainer) DOM.matchesContainer.style.display = viewName === 'matches' ? 'block' : 'none';
}

// Render Standings, Matches, and Bracket for Selected Phase
function renderPhaseData(tournament) {
  const phases = tournament.phases || [];
  const activePhase = phases[state.selectedPhaseIndex] || phases[0];

  if (!activePhase) return;

  const phaseName = activePhase.name || 'Fase';
  const hasBracket = Boolean(activePhase.bracket && activePhase.bracket.rounds && activePhase.bracket.rounds.length > 0);
  const isPlayoff = Boolean(activePhase.is_playoff || hasBracket);

  DOM.standingsPhaseName.textContent = phaseName;
  DOM.matchesPhaseName.textContent = phaseName;
  if (DOM.bracketPhaseName) DOM.bracketPhaseName.textContent = phaseName;

  if (isPlayoff) {
    if (DOM.viewTabBracket) DOM.viewTabBracket.style.display = 'inline-flex';
    if (!state.activeView || state.activeView === 'bracket' || state.activeView === 'standings') {
      switchPhaseView('bracket');
    } else {
      switchPhaseView(state.activeView);
    }
    renderBracketTree(activePhase, tournament);
  } else {
    if (DOM.viewTabBracket) DOM.viewTabBracket.style.display = 'none';
    if (state.activeView === 'bracket') {
      switchPhaseView('standings');
    } else {
      switchPhaseView(state.activeView || 'standings');
    }
  }

  // 1. Standings Table
  const standings = activePhase.standings || [];
  const sitasStanding = standings.find(
    (s) => s.club_name.toUpperCase().includes(state.targetClub) || (isNationalTournament(tournament) && s.club_name.toUpperCase().includes('CAPITAL'))
  );

  DOM.sitasPosNum.textContent = sitasStanding ? `#${sitasStanding.position}` : '-';

  if (standings.length === 0) {
    DOM.standingsTbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding: 2rem; color: var(--text-muted);">Sin tabla de posiciones disponible para esta fase</td></tr>`;
  } else {
    DOM.standingsTbody.innerHTML = standings
      .map((s) => {
        const isSitas = s.club_name.toUpperCase().includes(state.targetClub) || (isNationalTournament(tournament) && s.club_name.toUpperCase().includes('CAPITAL'));
        const goalDiff = s.goal_diff > 0 ? `+${s.goal_diff}` : s.goal_diff;

        return `
          <tr class="${isSitas ? 'sitas-row' : ''}">
            <td class="td-pos"><span class="pos-pill">${s.position}</span></td>
            <td>
              <div class="club-cell">
                ${renderTeamBadge(s.club_name)}
                <a class="club-link" data-club="${s.club_name}">${s.club_name}</a>
              </div>
            </td>
            <td class="td-num"><strong>${s.points}</strong></td>
            <td class="td-num">${s.played}</td>
            <td class="td-num" style="color: var(--accent-green); font-weight: 600;">${s.won}</td>
            <td class="td-num" style="color: #ef4444;">${s.lost}</td>
            <td class="td-num hide-mobile">${s.goals_for}</td>
            <td class="td-num hide-mobile">${s.goals_against}</td>
            <td class="td-num" style="font-weight: 600;">${goalDiff}</td>
          </tr>
        `;
      })
      .join('');
  }

  // 2. Matches List
  let matches = activePhase.matches || [];
  if (state.onlySitasMatches) {
    matches = matches.filter(
      (m) =>
        m.home_club_name.toUpperCase().includes(state.targetClub) ||
        m.away_club_name.toUpperCase().includes(state.targetClub) ||
        (isNationalTournament(tournament) && (m.home_club_name.toUpperCase().includes('CAPITAL') || m.away_club_name.toUpperCase().includes('CAPITAL')))
    );
  }

  if (state.searchQuery) {
    const q = state.searchQuery.toLowerCase();
    matches = matches.filter(
      (m) =>
        (m.home_club_name || '').toLowerCase().includes(q) ||
        (m.away_club_name || '').toLowerCase().includes(q) ||
        (m.round_name || '').toLowerCase().includes(q) ||
        (m.venue || '').toLowerCase().includes(q)
    );
  }

  DOM.matchesTabCount.textContent = matches.length;

  if (matches.length === 0) {
    DOM.matchesList.innerHTML = `
      <div style="text-align:center; padding: 2.5rem; color: var(--text-muted); background: var(--bg-input); border-radius: var(--radius-md);">
        <i data-lucide="calendar-x" style="width: 32px; height: 32px; margin-bottom: 0.5rem;"></i>
        <p>No hay partidos registrados para los filtros seleccionados.</p>
      </div>
    `;
  } else {
    const rounds = {};
    matches.forEach((m) => {
      const r = m.round_name || 'Partidos de la Fase';
      if (!rounds[r]) rounds[r] = [];
      rounds[r].push(m);
    });

    let matchesHtml = '';
    for (const [roundName, roundMatches] of Object.entries(rounds)) {
      matchesHtml += `
        <div class="round-group">
          <div class="round-title"><i data-lucide="flag"></i> ${roundName}</div>
          <div class="matches-cards-container">
      `;

      roundMatches.forEach((m) => {
        const isSitasHome = m.home_club_name.toUpperCase().includes(state.targetClub) || (isNationalTournament(tournament) && m.home_club_name.toUpperCase().includes('CAPITAL'));
        const isSitasAway = m.away_club_name.toUpperCase().includes(state.targetClub) || (isNationalTournament(tournament) && m.away_club_name.toUpperCase().includes('CAPITAL'));
        const isSitas = isSitasHome || isSitasAway;

        let statusTag = '';
        if (m.played) {
          const homeScore = m.home_score ?? 0;
          const awayScore = m.away_score ?? 0;
          if (isSitas) {
            const sitasWon = (isSitasHome && homeScore > awayScore) || (isSitasAway && awayScore > homeScore);
            statusTag = sitasWon
              ? `<span class="match-status-tag win">Victoria</span>`
              : `<span class="match-status-tag loss">Derrota</span>`;
          } else {
            statusTag = `<span class="match-status-tag win">Finalizado</span>`;
          }
        } else {
          statusTag = `<span class="match-status-tag pending">Pendiente</span>`;
        }

        const dateStr = m.scheduled_at
          ? new Date(m.scheduled_at).toLocaleDateString('es-AR', {
              day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
            })
          : 'Horario a confirmar';

        matchesHtml += `
          <div class="match-card ${isSitas ? 'sitas-match' : ''}">
            <div class="match-meta">
              <span class="match-date"><i data-lucide="clock" style="width:13px; height:13px;"></i> ${dateStr}</span>
              ${statusTag}
            </div>
            <div class="match-teams">
              <div class="team-row ${isSitasHome ? 'sitas-team' : ''} ${m.played && m.home_score > m.away_score ? 'winner' : ''}">
                <span style="display:inline-flex;align-items:center;gap:0.4rem;">${renderTeamBadge(m.home_club_name)}${m.home_club_name}</span>
                <span class="team-score">${m.played ? m.home_score : '-'}</span>
              </div>
              <div class="team-row ${isSitasAway ? 'sitas-team' : ''} ${m.played && m.away_score > m.home_score ? 'winner' : ''}">
                <span style="display:inline-flex;align-items:center;gap:0.4rem;">${renderTeamBadge(m.away_club_name)}${m.away_club_name}</span>
                <span class="team-score">${m.played ? m.away_score : '-'}</span>
              </div>
            </div>
          </div>
        `;
      });

      matchesHtml += `</div></div>`;
    }

    DOM.matchesList.innerHTML = matchesHtml;
  }

  if (window.lucide) window.lucide.createIcons();
}

// Render Interactive Bracket Tree Viewer
function renderBracketTree(activePhase, tournament) {
  const container = DOM.bracketTreeViewer;
  if (!container) return;

  let bracketData = activePhase.bracket;
  if (!bracketData || !bracketData.rounds || bracketData.rounds.length === 0) {
    bracketData = buildBracketFromMatches(activePhase.matches || []);
  }

  const rounds = bracketData.rounds || [];
  if (rounds.length === 0) {
    container.innerHTML = `
      <div style="text-align:center; padding: 2.5rem; color: var(--text-muted);">
        <i data-lucide="git-branch" style="width: 32px; height: 32px; margin-bottom: 0.5rem;"></i>
        <p>No se encontraron cruces eliminatorios registrados para esta copa.</p>
      </div>
    `;
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  // Sort rounds logically: Cuartos -> Semifinales -> Final -> Tercer puesto
  const sortedRounds = [...rounds].sort((a, b) => {
    return getRoundSortWeight(a.round_name) - getRoundSortWeight(b.round_name);
  });

  let html = `<div class="bracket-tree">`;

  sortedRounds.forEach((round) => {
    html += `
      <div class="bracket-round-col">
        <div class="bracket-round-title">
          <i data-lucide="trophy" style="width:16px;height:16px;"></i>
          ${round.round_name}
        </div>
        <div class="bracket-round-matches">
    `;

    (round.matches || []).forEach((m) => {
      const homeName = m.home_club?.name || m.home_club_name || 'Por definir';
      const awayName = m.away_club?.name || m.away_club_name || 'Por definir';
      const isSitasHome = homeName.toUpperCase().includes(state.targetClub) || (isNationalTournament(tournament) && homeName.toUpperCase().includes('CAPITAL'));
      const isSitasAway = awayName.toUpperCase().includes(state.targetClub) || (isNationalTournament(tournament) && awayName.toUpperCase().includes('CAPITAL'));
      const isSitas = isSitasHome || isSitasAway;

      const played = Boolean(m.played);
      const hasGames = Array.isArray(m.games) && m.games.length > 0;

      // Determine series winners
      const isHomeSeriesWin = Boolean(m.home_club?.is_winner) || m.series_winner === 'home';
      const isAwaySeriesWin = Boolean(m.away_club?.is_winner) || m.series_winner === 'away';
      const isFinished = Boolean(m.is_finished) || isHomeSeriesWin || isAwaySeriesWin || (played && !hasGames);

      const homeWinner = isHomeSeriesWin || (!hasGames && played && m.home_score !== null && m.away_score !== null && m.home_score > m.away_score);
      const awayWinner = isAwaySeriesWin || (!hasGames && played && m.home_score !== null && m.away_score !== null && m.away_score > m.home_score);

      const homeLogo = m.home_club?.logo_url || getClubLogoUrl(homeName);
      const awayLogo = m.away_club?.logo_url || getClubLogoUrl(awayName);

      // Status badge
      let statusBadgeHtml = '';
      if (isFinished) {
        statusBadgeHtml = `<span class="badge-status-finished" style="font-size:0.68rem; padding: 2px 6px; border-radius:4px; background: rgba(16,185,129,0.15); color:#4ade80; font-weight:700;">Finalizado</span>`;
      } else if (played) {
        statusBadgeHtml = `<span class="badge-status-live" style="font-size:0.68rem; padding: 2px 6px; border-radius:4px;">En juego</span>`;
      } else {
        statusBadgeHtml = `<span style="font-size:0.68rem; padding: 2px 6px; border-radius:4px; background: rgba(255,255,255,0.05); color:var(--text-muted);">Pendiente</span>`;
      }

      // Render score badges (columns for each game if series, or single badge)
      let homeScoresHtml = '';
      let awayScoresHtml = '';

      if (hasGames) {
        homeScoresHtml = `<div class="bracket-scores-group">` + m.games.map((g) => {
          const scoreText = (g.played && g.home_score !== null) ? g.home_score : '-';
          const isWin = Boolean(g.home_winner);
          return `<span class="bracket-score-badge ${isWin ? 'winner' : ''} ${!g.played ? 'score-pending' : ''}">${scoreText}</span>`;
        }).join('') + `</div>`;

        awayScoresHtml = `<div class="bracket-scores-group">` + m.games.map((g) => {
          const scoreText = (g.played && g.away_score !== null) ? g.away_score : '-';
          const isWin = Boolean(g.away_winner);
          return `<span class="bracket-score-badge ${isWin ? 'winner' : ''} ${!g.played ? 'score-pending' : ''}">${scoreText}</span>`;
        }).join('') + `</div>`;
      } else {
        homeScoresHtml = `<div class="bracket-scores-group"><span class="bracket-score-badge ${homeWinner ? 'winner' : ''} ${!played ? 'score-pending' : ''}">${played && m.home_score !== null ? m.home_score : '-'}</span></div>`;
        awayScoresHtml = `<div class="bracket-scores-group"><span class="bracket-score-badge ${awayWinner ? 'winner' : ''} ${!played ? 'score-pending' : ''}">${played && m.away_score !== null ? m.away_score : '-'}</span></div>`;
      }

      let nextInfoHtml = '';
      if (m.scheduled_at || m.venue) {
        let dateStr = '';
        if (m.scheduled_at) {
          try {
            const d = new Date(m.scheduled_at.replace(' ', 'T'));
            if (!isNaN(d.getTime())) {
              dateStr = d.toLocaleDateString('es-AR', {
                day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
              });
            }
          } catch (e) {
            dateStr = m.scheduled_at;
          }
        }
        const venueStr = m.venue ? `· ${m.venue}` : '';
        if (dateStr || venueStr) {
          nextInfoHtml = `
            <div class="bracket-match-footer">
              <i data-lucide="clock" style="width:13px; height:13px; flex-shrink:0;"></i>
              <span>${dateStr} ${venueStr}</span>
            </div>
          `;
        }
      }

      html += `
        <div class="bracket-match-node ${isSitas ? 'sitas-match' : ''}">
          <div class="bracket-node-header">
            <span class="bracket-node-label">${m.bracket_label || round.round_name}</span>
            ${statusBadgeHtml}
          </div>

          <div class="bracket-team-item ${homeWinner ? 'winner' : ''} ${isSitasHome ? 'sitas-team' : ''}">
            <div class="bracket-team-info">
              ${homeLogo ? `<img src="${homeLogo}" alt="${homeName}" class="bracket-team-logo" onerror="this.style.display='none'">` : `<i data-lucide="shield" style="width:18px;height:18px;color:var(--text-muted);flex-shrink:0;"></i>`}
              <span class="bracket-team-name-text" title="${homeName}">${homeName}</span>
            </div>
            ${homeScoresHtml}
          </div>

          <div class="bracket-team-item ${awayWinner ? 'winner' : ''} ${isSitasAway ? 'sitas-team' : ''}">
            <div class="bracket-team-info">
              ${awayLogo ? `<img src="${awayLogo}" alt="${awayName}" class="bracket-team-logo" onerror="this.style.display='none'">` : `<i data-lucide="shield" style="width:18px;height:18px;color:var(--text-muted);flex-shrink:0;"></i>`}
              <span class="bracket-team-name-text" title="${awayName}">${awayName}</span>
            </div>
            ${awayScoresHtml}
          </div>

          ${nextInfoHtml}
        </div>
      `;
    });

    html += `</div></div>`;
  });

  html += `</div>`;
  container.innerHTML = html;
  if (window.lucide) window.lucide.createIcons();

  // Initialize smooth drag-to-scroll, scroll arrows, and hint indicator
  setupBracketInteractions();
}

// Setup horizontal drag, arrow navigation and scroll cues for bracket
function setupBracketInteractions() {
  const container = DOM.bracketTreeViewer;
  if (!container) return;

  const btnPrev = document.getElementById('bracket-btn-prev');
  const btnNext = document.getElementById('bracket-btn-next');
  const hint = document.getElementById('bracket-scroll-hint');

  const updateControls = () => {
    const hasOverflow = container.scrollWidth > container.clientWidth + 10;
    if (hint) {
      if (!hasOverflow || container.scrollLeft > 40) {
        hint.style.opacity = '0';
        hint.style.pointerEvents = 'none';
      } else {
        hint.style.opacity = '1';
        hint.style.pointerEvents = 'auto';
      }
    }
    if (btnPrev) {
      const atStart = container.scrollLeft <= 5;
      btnPrev.disabled = atStart;
      btnPrev.style.opacity = atStart ? '0.35' : '1';
    }
    if (btnNext) {
      const atEnd = container.scrollLeft + container.clientWidth >= container.scrollWidth - 10;
      btnNext.disabled = atEnd;
      btnNext.style.opacity = atEnd ? '0.35' : '1';
    }
  };

  if (!container._interactionsBound) {
    container._interactionsBound = true;

    btnPrev?.addEventListener('click', () => {
      container.scrollBy({ left: -300, behavior: 'smooth' });
    });
    btnNext?.addEventListener('click', () => {
      container.scrollBy({ left: 300, behavior: 'smooth' });
    });

    container.addEventListener('scroll', updateControls, { passive: true });
    window.addEventListener('resize', updateControls, { passive: true });

    // Drag-to-scroll for mouse users
    let isDown = false;
    let startX = 0;
    let scrollLeft = 0;

    container.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      isDown = true;
      container.classList.add('is-dragging');
      startX = e.pageX - container.offsetLeft;
      scrollLeft = container.scrollLeft;
    });

    window.addEventListener('mouseup', () => {
      if (isDown) {
        isDown = false;
        container.classList.remove('is-dragging');
      }
    });

    container.addEventListener('mouseleave', () => {
      if (isDown) {
        isDown = false;
        container.classList.remove('is-dragging');
      }
    });

    container.addEventListener('mousemove', (e) => {
      if (!isDown) return;
      e.preventDefault();
      const x = e.pageX - container.offsetLeft;
      const walk = (x - startX) * 1.5;
      container.scrollLeft = scrollLeft - walk;
    });
  }

  // Update controls state
  setTimeout(updateControls, 60);
}

// Helper to sort playoff rounds chronologically
function getRoundSortWeight(name) {
  const n = (name || '').toLowerCase().trim();
  if (n.includes('32')) return 5;
  if (n.includes('16') || n.includes('diecis')) return 10;
  if (n.includes('octav')) return 20;
  if (n.includes('cuart') && !n.includes('puesto')) return 30;
  if (n.includes('semi')) return 40;
  // Tercer y cuarto puesto: después de semifinal (40) y antes de final (50)
  if (
    n.includes('tercer') ||
    n.includes('tercero') ||
    n.includes('3er') ||
    n.includes('3°') ||
    n.includes('3º') ||
    n.includes('3ro') ||
    n.includes('bronce') ||
    n.includes('cuarto puesto') ||
    n.includes('4to puesto') ||
    n.includes('4° puesto') ||
    n.includes('4º puesto')
  ) {
    return 45;
  }
  if (n.includes('final')) return 50;
  if (n.includes('5') || n.includes('quinto')) return 60;
  if (n.includes('7') || n.includes('sept') || n.includes('sépt')) return 70;
  if (n.includes('9') || n.includes('noveno')) return 80;
  if (n.includes('11')) return 85;
  if (n.includes('13')) return 90;
  if (n.includes('15')) return 95;
  return 99;
}

// Fallback: Build bracket tree structure from flat matches list
function buildBracketFromMatches(matches) {
  const roundsMap = {};
  matches.forEach((m) => {
    const rName = m.round_name || 'Eliminatoria';
    if (!roundsMap[rName]) roundsMap[rName] = {};

    const hName = m.home_club_name || m.home_club?.name || 'Por definir';
    const aName = m.away_club_name || m.away_club?.name || 'Por definir';
    const pairKey = [hName, aName].sort().join('___');

    if (!roundsMap[rName][pairKey]) {
      roundsMap[rName][pairKey] = {
        bracket_label: rName,
        match_id: m.clupik_id,
        home_club: { name: hName, is_winner: false },
        away_club: { name: aName, is_winner: false },
        games: [],
        home_score: m.home_score,
        away_score: m.away_score,
        played: false,
        scheduled_at: m.scheduled_at,
        venue: m.venue,
      };
    }

    const entry = roundsMap[rName][pairKey];
    const isDirect = entry.home_club.name === hName;
    const gPlayed = Boolean(m.played);
    const hs = m.home_score;
    const as = m.away_score;
    const gHScore = isDirect ? hs : as;
    const gAScore = isDirect ? as : hs;
    const gHWin = (gPlayed && gHScore !== null && gAScore !== null) ? gHScore > gAScore : false;
    const gAWin = (gPlayed && gHScore !== null && gAScore !== null) ? gAScore > gHScore : false;

    entry.games.push({
      match_id: m.clupik_id,
      game_number: entry.games.length + 1,
      home_score: gHScore,
      away_score: gAScore,
      home_winner: gHWin,
      away_winner: gAWin,
      played: gPlayed,
    });
  });

  const sortedNames = Object.keys(roundsMap).sort((a, b) => getRoundSortWeight(a) - getRoundSortWeight(b));
  return {
    rounds: sortedNames.map((name) => {
      const matchups = Object.values(roundsMap[name]);
      matchups.forEach((mu) => {
        mu.played = mu.games.some((g) => g.played);
        const hWins = mu.games.filter((g) => g.played && g.home_winner).length;
        const aWins = mu.games.filter((g) => g.played && g.away_winner).length;
        if (hWins >= 2 || (mu.games.length === 1 && hWins === 1)) {
          mu.home_club.is_winner = true;
          mu.is_finished = true;
        } else if (aWins >= 2 || (mu.games.length === 1 && aWins === 1)) {
          mu.away_club.is_winner = true;
          mu.is_finished = true;
        } else {
          mu.is_finished = false;
        }
      });
      return {
        round_name: name,
        matches: matchups,
      };
    }),
  };
}

// Update Global KPIs based on active season
function updateKPIs() {
  const tournaments = (state.data?.tournaments || []).filter(
    (t) => (!state.selectedSeason || t.season === state.selectedSeason) && !isNationalTournament(t)
  );

  let totalPlayed = 0;
  let totalWon = 0;
  let totalLost = 0;
  let totalPoints = 0;
  let sitasTournamentsCount = 0;

  tournaments.forEach((t) => {
    let playedInTournament = false;
    (t.phases || []).forEach((p) => {
      const s = (p.standings || []).find((st) => st.club_name.toUpperCase().includes(state.targetClub));
      if (s) {
        playedInTournament = true;
        totalPlayed += s.played || 0;
        totalWon += s.won || 0;
        totalLost += s.lost || 0;
        totalPoints += s.points || 0;
      }
    });
    if (playedInTournament) sitasTournamentsCount++;
  });

  const winrate = totalPlayed > 0 ? Math.round((totalWon / totalPlayed) * 100) : 0;

  DOM.kpiTournaments.textContent = sitasTournamentsCount;
  DOM.kpiPlayed.textContent = totalPlayed;
  DOM.kpiWon.textContent = totalWon;
  DOM.kpiLost.textContent = totalLost;
  DOM.kpiWinrate.textContent = `${winrate}%`;
  DOM.kpiPoints.textContent = totalPoints;
}

// Rival Head-to-Head Modal
function openRivalModal(rivalName) {
  if (!state.data?.tournaments) return;

  DOM.modalRivalName.textContent = rivalName;
  const h2hMatches = [];

  state.data.tournaments.forEach((t) => {
    (t.phases || []).forEach((p) => {
      (p.matches || []).forEach((m) => {
        const involvesSitas = m.home_club_name.toUpperCase().includes(state.targetClub) ||
                              m.away_club_name.toUpperCase().includes(state.targetClub);
        const involvesRival = m.home_club_name.toUpperCase().includes(rivalName.toUpperCase()) ||
                              m.away_club_name.toUpperCase().includes(rivalName.toUpperCase());

        if (involvesSitas && involvesRival) {
          h2hMatches.push({ ...m, tournament_name: t.name, phase_name: p.name });
        }
      });
    });
  });

  let won = 0, lost = 0, played = 0;
  h2hMatches.forEach((m) => {
    if (m.played) {
      played++;
      const isSitasHome = m.home_club_name.toUpperCase().includes(state.targetClub);
      if (isSitasHome ? m.home_score > m.away_score : m.away_score > m.home_score) {
        won++;
      } else {
        lost++;
      }
    }
  });

  DOM.modalBodyContent.innerHTML = `
    <div style="display: flex; gap: 1rem; background: var(--bg-input); padding: 1rem; border-radius: var(--radius-md); justify-content: space-around; text-align: center;">
      <div>
        <span style="font-size: 1.4rem; font-weight: 800; color: var(--text-primary);">${played}</span>
        <div style="font-size: 0.75rem; color: var(--text-muted);">Partidos</div>
      </div>
      <div>
        <span style="font-size: 1.4rem; font-weight: 800; color: var(--accent-green);">${won}</span>
        <div style="font-size: 0.75rem; color: var(--text-muted);">Victorias SITAS</div>
      </div>
      <div>
        <span style="font-size: 1.4rem; font-weight: 800; color: #ef4444;">${lost}</span>
        <div style="font-size: 0.75rem; color: var(--text-muted);">Victorias Rival</div>
      </div>
    </div>

    <h4 style="font-size: 0.95rem; font-family: var(--font-heading); margin-top: 0.5rem;">Historial de Partidos</h4>
    <div style="display: flex; flex-direction: column; gap: 0.5rem; max-height: 350px; overflow-y: auto;">
      ${
        h2hMatches.length === 0
          ? `<p style="color: var(--text-muted); font-size: 0.88rem;">No hay partidos registrados contra este rival aún.</p>`
          : h2hMatches
              .map((m) => `
                <div style="background: var(--bg-input); border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); padding: 0.75rem; font-size: 0.85rem;">
                  <div style="display: flex; justify-content: space-between; color: var(--text-muted); font-size: 0.75rem; margin-bottom: 0.3rem;">
                    <span>${m.tournament_name}</span>
                    <span>${m.phase_name}</span>
                  </div>
                  <div style="display: flex; justify-content: space-between; font-weight: 600;">
                    <span style="display:inline-flex;align-items:center;gap:0.4rem;">${renderTeamBadge(m.home_club_name)}${m.home_club_name} vs ${renderTeamBadge(m.away_club_name)}${m.away_club_name}</span>
                    <span style="font-family: var(--font-heading);">${m.played ? `${m.home_score} - ${m.away_score}` : 'Pendiente'}</span>
                  </div>
                </div>
              `)
              .join('')
      }
    </div>
  `;

  DOM.h2hModal.style.display = 'flex';
}

// Setup Event Listeners
function setupEventListeners() {
  // Theme Toggle
  DOM.themeToggle.addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('sitas_theme', state.theme);
    applyTheme(state.theme);
  });

  // Scope Switcher (Metro vs Nacional)
  DOM.scopeTabMetro.addEventListener('click', () => {
    if (state.currentScope === 'METRO') return;
    state.currentScope = 'METRO';
    state.selectedCategory = 'PRIMERA A';
    state.selectedEdition = 'CLAUSURA';
    DOM.scopeTabMetro.classList.add('active');
    DOM.scopeTabMetro.setAttribute('aria-selected', 'true');
    DOM.scopeTabNacional.classList.remove('active');
    DOM.scopeTabNacional.setAttribute('aria-selected', 'false');
    populateCategories();
  });

  DOM.scopeTabNacional.addEventListener('click', () => {
    if (state.currentScope === 'NACIONAL') return;
    state.currentScope = 'NACIONAL';
    state.selectedCategory = 'LIGA FEDERAL MAYORES FEMENINA';
    state.selectedEdition = 'ALL';
    DOM.scopeTabNacional.classList.add('active');
    DOM.scopeTabNacional.setAttribute('aria-selected', 'true');
    DOM.scopeTabMetro.classList.remove('active');
    DOM.scopeTabMetro.setAttribute('aria-selected', 'false');
    populateCategories();
  });

  // Season Picker
  DOM.seasonSelect.addEventListener('change', (e) => {
    state.selectedSeason = e.target.value;
    updateKPIs();
    populateCategories();
  });

  // Category Pills
  DOM.categoryPills.addEventListener('click', (e) => {
    const pill = e.target.closest('.pill');
    if (!pill) return;
    document.querySelectorAll('.pill').forEach((p) => {
      p.classList.remove('active');
      p.setAttribute('aria-selected', 'false');
    });
    pill.classList.add('active');
    pill.setAttribute('aria-selected', 'true');
    state.selectedCategory = pill.dataset.category;
    
    if (state.currentScope === 'METRO') {
      renderEditionFilters();
    }
    resolveActiveTournament();
  });

  // Search Input (filters matches in active tournament)
  DOM.searchInput?.addEventListener('input', (e) => {
    state.searchQuery = e.target.value.trim();
    const tournament = state.data?.tournaments?.find((t) => t.id === state.selectedTournamentId);
    if (tournament) renderPhaseData(tournament);
  });

  // Edition Filter Buttons (Apertura / Clausura / Clasificatorio)
  DOM.editionFilters?.addEventListener('click', (e) => {
    const btn = e.target.closest('.filter-btn');
    if (!btn) return;
    document.querySelectorAll('.edition-filters .filter-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.selectedEdition = btn.dataset.edition;
    resolveActiveTournament();
  });

  // Only SITAS Toggle
  DOM.onlySitasToggle.addEventListener('change', (e) => {
    state.onlySitasMatches = e.target.checked;
    const tournament = state.data?.tournaments?.find((t) => t.id === state.selectedTournamentId);
    if (tournament) renderPhaseData(tournament);
  });

  // Tournament Sidebar Selection (if exists)
  DOM.tournamentNavList?.addEventListener('click', (e) => {
    const item = e.target.closest('.tournament-nav-item');
    if (!item) return;
    selectTournament(Number(item.dataset.id));
  });

  // Phase Tab Selection
  DOM.phasesTabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.phase-tab');
    if (!tab) return;
    document.querySelectorAll('.phase-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    state.selectedPhaseIndex = Number(tab.dataset.phaseIdx);
    const tournament = state.data?.tournaments?.find((t) => t.id === state.selectedTournamentId);
    if (tournament) renderPhaseData(tournament);
  });

  // View Switcher (Standings vs Bracket vs Matches)
  DOM.viewTabStandings.addEventListener('click', () => switchPhaseView('standings'));
  if (DOM.viewTabBracket) {
    DOM.viewTabBracket.addEventListener('click', () => switchPhaseView('bracket'));
  }
  DOM.viewTabMatches.addEventListener('click', () => switchPhaseView('matches'));

  // Rival Link Click in Standings Table
  DOM.standingsTbody.addEventListener('click', (e) => {
    const link = e.target.closest('.club-link');
    if (!link) return;
    openRivalModal(link.dataset.club);
  });

  // Modal Close
  DOM.modalClose.addEventListener('click', () => {
    DOM.h2hModal.style.display = 'none';
  });

  DOM.h2hModal.addEventListener('click', (e) => {
    if (e.target === DOM.h2hModal) {
      DOM.h2hModal.style.display = 'none';
    }
  });
}

// Apply Theme
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  DOM.themeIcon.setAttribute('data-lucide', theme === 'dark' ? 'moon' : 'sun');
  if (window.lucide) window.lucide.createIcons();
}

function showError(msg) {
  DOM.emptyState.innerHTML = `
    <i data-lucide="alert-triangle" class="empty-icon" style="color: #ef4444;"></i>
    <h3>Error de carga</h3>
    <p>${msg}</p>
  `;
  if (window.lucide) window.lucide.createIcons();
}

// ==========================================
// Módulo: Próxima Fecha (PDF Importado)
// ==========================================
function resolveMediaUrl(url) {
  if (!url) return null;
  if (url.startsWith('/uploads/')) {
    return url.replace(/^\/+/, '');
  }
  return url;
}

function formatRound(r) {
  if (!r && r !== 0) return '';
  let str = String(r).trim();
  if (!str) return '';

  if (/^\d+$/.test(str)) {
    return `Fecha ${str}`;
  }

  // Normalización y corrección de OCR en instancias
  str = str
    .replace(/\b(Cope|Cap[ao])\b/gi, 'Copa')
    .replace(/\bCopa\s+(?:de\s+)?(Cro|Ono|0ro|Qro|Dra|Dro|Ore|Opo|Oro)\b/gi, 'Copa Oro')
    .replace(/\b(Cro|Ono|0ro|Qro)\b/gi, 'Oro')
    .replace(/\bCopa\s+de\s+(Oro|Plata|Bronce)\b/gi, (_, p1) => `Copa ${p1.charAt(0).toUpperCase() + p1.slice(1).toLowerCase()}`)
    .replace(/\b(Pueslo|Punsto|Pucsto|Puetso|Puosto|Pvuesto)\b/gi, 'Puesto')
    .replace(/\b(Iida|lIda|Ilda|1da|lda|ida)\b/gi, 'Ida')
    .replace(/\b(Vue1ta|Vuetta|Vuelita)\b/gi, 'Vuelta')
    .replace(/\b(Fina1|Flna1|Flnal)\b/gi, 'Final')
    .replace(/\b(Semifial|Seminal)\b/gi, 'Semifinal')
    .replace(/\bAmistos0\b/gi, 'Amistoso')
    .replace(/(?<!\d)([2-9])[029#\+′'*°º"ª]?\s*(?=Puesto|Partido)/gi, '$1° ')
    .replace(/\ba[l1I]\s*g[\*°º'"ª]?(?=\s|$)/gi, 'al 9°')
    .replace(/5[09′'*°ºe]?\s*al\s*10[9f°'*]?\s*Puesto/gi, '5° al 10° Puesto')
    .replace(/5[09′'*°º]?\s*al\s*9[9°'*]?\s*Puesto/gi, '5° al 9° Puesto')
    .replace(/Puesto\s+del\s+5[09′'*°º]?\s*a[l1]\s*10[9f°'*]?/gi, 'Puesto del 5° al 10°')
    .replace(/Puesto\s+del\s+5[09′'*°º]?\s*a[l1]\s*9[9°'*"]?/gi, 'Puesto del 5° al 9°')
    .replace(/Puesto\s+del\s+9['*°º]?\s*a[l1]\s*11['*°º]?/gi, 'Puesto del 9° al 11°')
    .replace(/\s*-\s*/g, ' - ')
    .replace(/\b(Copa\s+(?:Oro|Plata|Bronce))\s+(?!-)(Final|Semifinal|Cuartos|\d+°)/gi, '$1 - $2')
    .replace(/\s+/g, ' ')
    .trim();

  return str;
}

function formatClubDisplayName(name) {
  if (!name) return '';
  return String(name)
    .replace(/\b[S5]ITA[S5]\b/gi, 'SITAS')
    .replace(/\b(Cludad|CIudad|Cudad|Cuidad|Chadad|pepn)\b/gi, 'Ciudad')
    .replace(/\bCiudad\s+6\b/gi, 'Ciudad B')
    .replace(/\b(Hacoa\]|Hacoal|Hacoai)\b/gi, 'Hacoaj')
    .replace(/\b(Ballesier|Ballster)\b/gi, 'Ballester')
    .replace(/\b(Hernindez|Hemandez|Hernander)\b/gi, 'Hernandez')
    .replace(/\b5ocial\s+Parque\b/gi, 'Social Parque')
    .trim();
}

function getStageBadgeHtml(roundNum) {
  const roundStr = formatRound(roundNum);
  if (!roundStr) return '';

  const upper = roundStr.toUpperCase();
  let stageClass = 'stage-default';
  let icon = 'flag';

  if (upper.includes('ORO') || upper.includes('FINAL') || upper.includes('SEMI')) {
    stageClass = 'stage-gold';
    icon = 'trophy';
  } else if (upper.includes('PLATA')) {
    stageClass = 'stage-silver';
    icon = 'trophy';
  } else if (upper.includes('BRONCE') || upper.includes('3°') || upper.includes('TERCER')) {
    stageClass = 'stage-bronze';
    icon = 'trophy';
  } else if (upper.includes('AMISTOSO')) {
    stageClass = 'stage-blue';
    icon = 'activity';
  } else if (upper.startsWith('FECHA')) {
    stageClass = 'stage-default';
    icon = 'calendar';
  }

  return `
    <span class="upcoming-stage-badge ${stageClass}" title="Instancia: ${roundStr}">
      <i data-lucide="${icon}"></i>
      ${roundStr}
    </span>
  `;
}

async function loadUpcomingSchedule() {
  const grid = document.getElementById('upcoming-matches-grid');
  const roundInfo = document.getElementById('upcoming-round-info');
  if (!grid) return;

  try {
    let matches = [];

    // Intento 1: API dinámica (cuando corre con server.py local)
    try {
      const res = await fetch('/api/schedule/upcoming?sitas_only=1');
      if (res.ok) {
        const data = await res.json();
        matches = data.matches || [];
      } else {
        throw new Error('API no disponible');
      }
    } catch {
      // Intento 2: Fallback estático para GitHub Pages
      const resStatic = await fetch('upcoming.json');
      if (resStatic.ok) {
        const dataStatic = await resStatic.json();
        const allMatches = dataStatic.matches || [];
        matches = allMatches.filter((m) => m.is_sitas);
      }
    }

    if (matches.length === 0) {
      if (roundInfo) {
        roundInfo.innerHTML = `<i data-lucide="sun"></i> Receso de Temporada · Volvemos en 2027`;
      }
      grid.innerHTML = `
        <div class="upcoming-recess-card">
          <div class="recess-icon-wrap" aria-hidden="true">
            <i data-lucide="sparkles"></i>
          </div>
          <div class="recess-content">
            <span class="recess-pill">🏆 FIN DE TEMPORADA 2026 · RECESO</span>
            <h3>¡Cerramos un gran 2026! Nos volvemos a encontrar en 2027</h3>
            <p>
              Ya finalizaron todos los partidos oficiales del año. Estamos en receso de verano y retomaremos el cronograma semanal apenas comiencen las actividades y torneos de la <strong>temporada 2027</strong>.
            </p>
            <div class="recess-actions">
              <a href="#section-podiums" class="recess-btn recess-btn-primary">
                <i data-lucide="award"></i>
                <span>Ver Podios Históricos</span>
              </a>
              <a href="#section-tournaments" class="recess-btn recess-btn-secondary">
                <i data-lucide="shield"></i>
                <span>Repasar Torneos 2026</span>
              </a>
            </div>
          </div>
        </div>
      `;
      if (window.lucide) window.lucide.createIcons();
      return;
    }

    const isNationalSchedule = matches.some((m) => /LIGA FEDERAL|LIGA NACIONAL|ARGENTINO/i.test(m.category || ''));

    // Encabezado del cronograma: solo unificar la fecha/instancia si todas las categorías coinciden
    if (roundInfo && matches.length > 0) {
      const uniqueDates = [...new Set(matches.map((m) => (m.match_date || '').trim()).filter(Boolean))];
      let datesStr = '';
      if (uniqueDates.length === 1) {
        datesStr = uniqueDates[0];
      } else if (uniqueDates.length > 1) {
        datesStr = uniqueDates.join(' al ');
      }

      const uniqueRounds = [...new Set(matches.map((m) => formatRound(m.round_num)).filter(Boolean))];

      if (isNationalSchedule) {
        roundInfo.outerHTML = `
          <div style="display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;" id="upcoming-round-info">
            <span class="upcoming-meta-badge">
              <i data-lucide="trophy"></i> Liga Federal — ${escapeHtml(datesStr || '19 al 23/11/2026')}
            </span>
          </div>
        `;
      } else if (uniqueRounds.length === 1) {
        roundInfo.innerHTML = `<i data-lucide="calendar"></i> ${escapeHtml(uniqueRounds[0])} — ${escapeHtml(datesStr || 'Próxima Fecha')}`;
      } else {
        roundInfo.innerHTML = `<i data-lucide="calendar"></i> ${escapeHtml(datesStr ? 'Fin de Semana — ' + datesStr : 'Cronograma Oficial')}`;
      }
    }

    grid.innerHTML = matches.map((m) => {
      const isHome = /sitas|sita5/i.test(m.home_team);
      const isAway = /sitas|sita5/i.test(m.away_team);
      const venueStr = m.venue ? m.venue : (isHome ? 'SITAS' : m.home_team);
      const stageBadgeHtml = getStageBadgeHtml(m.round_num);

      const homeDisplay = formatClubDisplayName(m.home_team);
      const awayDisplay = formatClubDisplayName(m.away_team);
      const safeCat = escapeHtml(m.category);
      const safeDate = escapeHtml(m.match_date);
      const safeTime = escapeHtml(m.time);
      const safeHome = escapeHtml(homeDisplay);
      const safeAway = escapeHtml(awayDisplay);
      const safeVenue = escapeHtml(venueStr);

      const hasScore = Boolean((m.played || m.is_live) && m.home_score !== null && m.home_score !== undefined && m.away_score !== null && m.away_score !== undefined);
      const homeWin = Boolean(m.played && hasScore && Number(m.home_score) > Number(m.away_score));
      const awayWin = Boolean(m.played && hasScore && Number(m.away_score) > Number(m.home_score));

      return `
        <div class="upcoming-card">
          <div class="upcoming-card-header">
            <div class="upcoming-header-badges">
              <span class="upcoming-cat-badge">${safeCat}</span>
              ${stageBadgeHtml}
              ${m.is_live ? '<span class="upcoming-status-pill" style="background:rgba(239,68,68,0.18);color:#f87171;border-color:rgba(239,68,68,0.4);">🔴 En Juego</span>' : (hasScore ? '<span class="upcoming-status-pill">Finalizado</span>' : '')}
            </div>
            <span class="upcoming-datetime">
              <i data-lucide="clock" style="width:14px;height:14px;"></i>
              ${safeDate} · ${safeTime} hs
            </span>
          </div>

          <div class="upcoming-teams">
            <div class="upcoming-team-line ${isHome ? 'sitas' : ''}">
              <span style="display:inline-flex;align-items:center;gap:0.4rem;">${renderTeamBadge(homeDisplay, m.home_logo)}${safeHome}</span>
              ${hasScore
                ? `<span class="upcoming-score-badge ${homeWin ? 'winner' : ''}">${escapeHtml(m.home_score)}</span>`
                : (isHome ? '<span class="tag tag-category" style="font-size:0.65rem;">LOCAL</span>' : '')}
            </div>
            <div class="upcoming-team-line ${isAway ? 'sitas' : ''}">
              <span style="display:inline-flex;align-items:center;gap:0.4rem;">${renderTeamBadge(awayDisplay, m.away_logo)}${safeAway}</span>
              ${hasScore
                ? `<span class="upcoming-score-badge ${awayWin ? 'winner' : ''}">${escapeHtml(m.away_score)}</span>`
                : (isAway ? '<span class="tag tag-category" style="font-size:0.65rem;">VISITANTE</span>' : '')}
            </div>
          </div>

          <div class="upcoming-venue-box">
            <div class="upcoming-venue-line">
              <i data-lucide="map-pin" style="width:14px;height:14px;color:var(--accent-gold);"></i>
              <span>Sede: <strong>${safeVenue}</strong></span>
            </div>
            ${(() => {
              let r1 = (m.ref1 || '').trim();
              let r2 = (m.ref2 || '').trim();
              let obs = (m.observations || '').trim();
              if (!r2 && obs && /[\(\[\{][A-Za-z0-9\u03b2][\)\]\}]\s*$/.test(obs) && !/(localia|horarios|disponibilidad|presenta|gana|torneo|sede|lleguen|jugadoras)/i.test(obs)) {
                r2 = obs;
                obs = '';
              }
              const refs = [r1, r2].filter(Boolean).map(escapeHtml);
              const streamBtn = m.streaming_url
                ? `<a href="${escapeHtml(m.streaming_url)}" target="_blank" rel="noopener noreferrer" class="upcoming-stream-link"><i data-lucide="video" style="width:13px;height:13px;"></i> Ver Transmisión</a>`
                : '';
              return `
                ${refs.length ? `<div style="font-size:0.75rem;opacity:0.8;">Árbitros: ${refs.join(' / ')}</div>` : ''}
                ${obs ? `<div class="upcoming-obs-badge">ℹ️ ${escapeHtml(obs)}</div>` : ''}
                ${streamBtn}
              `;
            })()}
          </div>
        </div>
      `;
    }).join('');

    if (window.lucide) window.lucide.createIcons();
  } catch (err) {
    console.warn('No se pudieron cargar los próximos partidos:', err);
    grid.innerHTML = `
      <div class="upcoming-empty-card">
        <i data-lucide="calendar"></i>
        <p>Consultá el fixture de cada categoría en la sección de torneos.</p>
      </div>
    `;
    if (window.lucide) window.lucide.createIcons();
  }
}

// ==========================================
// Módulo: Noticias y Galería (Blog)
// ==========================================
let loadedPosts = [];

async function loadNewsFeed() {
  const grid = document.getElementById('news-posts-grid');
  if (!grid) return;

  try {
    let posts = [];

    // Intento 1: API dinámica (cuando corre con server.py local)
    try {
      const res = await fetch('/api/posts?limit=50');
      if (res.ok) {
        const data = await res.json();
        posts = data.posts || [];
      } else {
        throw new Error('API no disponible');
      }
    } catch {
      // Intento 2: Fallback estático para GitHub Pages
      const resStatic = await fetch('posts.json');
      if (resStatic.ok) {
        const dataStatic = await resStatic.json();
        posts = dataStatic.posts || [];
      }
    }

    loadedPosts = posts;

    if (loadedPosts.length === 0) {
      grid.innerHTML = `
        <div class="upcoming-empty-card" style="grid-column: 1/-1;">
          <i data-lucide="newspaper"></i>
          <p>Pronto publicaremos novedades y crónicas de partidos.</p>
        </div>
      `;
      if (window.lucide) window.lucide.createIcons();
      return;
    }

    grid.innerHTML = loadedPosts.map((p, idx) => {
      const dateStr = p.published_at ? new Date(p.published_at).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
      const resolvedImg = resolveMediaUrl(p.image_url);
      const img = resolvedImg || 'https://images.unsplash.com/photo-1546519638-68e109498ffc?auto=format&fit=crop&w=800&q=80';
      const safeTitle = escapeHtml(p.title);
      const safeCategory = escapeHtml(p.category || 'General');
      const safeSummary = escapeHtml(p.summary || p.content);

      return `
        <article class="news-card" onclick="openArticleModal(${idx})">
          <div class="news-img-wrap">
            <img src="${img}" alt="${safeTitle}" class="news-img" loading="lazy" onerror="this.src='https://images.unsplash.com/photo-1546519638-68e109498ffc?auto=format&fit=crop&w=800&q=80'">
            <span class="news-category-tag">${safeCategory}</span>
          </div>
          <div class="news-card-body">
            <h3 class="news-title">${safeTitle}</h3>
            <p class="news-summary">${safeSummary}</p>
            <span class="news-read-more">Leer artículo completo →</span>
          </div>
        </article>
      `;
    }).join('');

    if (window.lucide) window.lucide.createIcons();
  } catch (err) {
    console.warn('No se pudieron cargar noticias:', err);
  }
}

function setupScrollSpy() {
  const navLinks = document.querySelectorAll('.nav-links .nav-link:not(.admin-link)');
  const sections = [
    document.getElementById('section-upcoming'),
    document.getElementById('section-tournaments'),
    document.getElementById('section-podiums'),
    document.getElementById('section-streams'),
    document.getElementById('section-carousel'),
    document.getElementById('section-news')
  ].filter(Boolean);

  if (!sections.length) return;

  const onScroll = () => {
    const scrollPos = window.scrollY + 140;
    let currentSectionId = '';

    for (const section of sections) {
      const top = section.offsetTop;
      const height = section.offsetHeight;
      if (scrollPos >= top && scrollPos < top + height) {
        currentSectionId = section.id;
        break;
      }
    }

    if (!currentSectionId && window.scrollY < 200 && sections[0]) {
      currentSectionId = sections[0].id;
    }

    if (currentSectionId) {
      navLinks.forEach((link) => {
        const href = link.getAttribute('href');
        if (href === `#${currentSectionId}`) {
          link.classList.add('active');
        } else {
          link.classList.remove('active');
        }
      });
    }
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  // Also run on hashchange
  window.addEventListener('hashchange', onScroll);
  setTimeout(onScroll, 300);
}

window.openArticleModal = function(postIndex) {
  const post = loadedPosts[postIndex];
  if (!post) return;

  const modal = document.getElementById('article-modal');
  const title = document.getElementById('article-modal-title');
  const cat = document.getElementById('article-modal-category');
  const date = document.getElementById('article-modal-date');
  const img = document.getElementById('article-modal-img');
  const text = document.getElementById('article-modal-text');
  const btnClose = document.getElementById('article-modal-close');

  if (!modal) return;
  modal.classList.remove('modal-gallery-mode');

  title.textContent = post.title;
  cat.textContent = post.category || 'General';
  if (date) date.style.display = 'none';

  const resolvedImg = resolveMediaUrl(post.image_url);
  if (resolvedImg) {
    img.src = resolvedImg;
    img.style.display = 'block';
  } else {
    img.style.display = 'none';
  }

  text.textContent = post.content;
  text.style.display = 'block';
  modal.style.display = 'flex';

  const closeModal = () => {
    modal.classList.remove('modal-gallery-mode');
    modal.style.display = 'none';
  };

  if (btnClose) btnClose.onclick = closeModal;
  modal.onclick = (e) => {
    if (e.target === modal) closeModal();
  };
};


// ==========================================
// Módulo: Carrusel de Fotos (Momentos SITAS)
// ==========================================
let loadedCarouselPhotos = [];

async function loadPhotoCarousel() {
  const track = document.getElementById('carousel-track');
  const section = document.getElementById('section-carousel');
  if (!track || !section) return;

  try {
    let photos = [];

    // Intento 1: API dinámica
    try {
      const res = await fetch('/api/carousel');
      if (res.ok) {
        const data = await res.json();
        photos = data.photos || [];
      } else {
        throw new Error('API no disponible');
      }
    } catch {
      // Intento 2: Fallback estático para GitHub Pages
      const resStatic = await fetch('carousel.json');
      if (resStatic.ok) {
        const dataStatic = await resStatic.json();
        photos = dataStatic.photos || [];
      }
    }

    loadedCarouselPhotos = photos;

    if (!photos || photos.length === 0) {
      section.style.display = 'none';
      return;
    }

    section.style.display = 'block';

    // Para lograr un loop infinito continuo y fluido en cualquier resolución,
    // aseguramos al menos 8 elementos antes de duplicar para el marquee
    let list = [...photos];
    while (list.length < 8) {
      list = list.concat(photos);
    }
    const fullTrack = list.concat(list);

    track.innerHTML = fullTrack.map((p) => {
      const resolvedImg = resolveMediaUrl(p.image_url) || p.image_url;
      const titleEsc = (p.title || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
      const subEsc = (p.subtitle || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
      const safeTitle = escapeHtml(p.title);
      const safeSub = escapeHtml(p.subtitle);
      return `
        <div class="carousel-card" onclick="openCarouselModal('${resolvedImg.replace(/'/g, "\\'")}', '${titleEsc}', '${subEsc}')">
          <img src="${resolvedImg}" alt="${safeTitle || 'Foto SITAS'}" class="carousel-img" loading="lazy">
          ${(p.title || p.subtitle) ? `
            <div class="carousel-overlay">
              ${safeSub ? `<span class="carousel-pill">${safeSub}</span>` : ''}
              ${safeTitle ? `<span class="carousel-title">${safeTitle}</span>` : ''}
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    if (window.lucide) window.lucide.createIcons();
  } catch (err) {
    console.warn('No se pudo cargar el carrusel de fotos:', err);
    if (section) section.style.display = 'none';
  }
}

window.openCarouselModal = function(imgUrl, title, subtitle) {
  const modal = document.getElementById('article-modal');
  const modalTitle = document.getElementById('article-modal-title');
  const modalCat = document.getElementById('article-modal-category');
  const modalImg = document.getElementById('article-modal-img');
  const modalText = document.getElementById('article-modal-text');
  const btnClose = document.getElementById('article-modal-close');

  if (!modal) return;

  modal.classList.add('modal-gallery-mode');

  if (modalTitle) modalTitle.textContent = title || 'Momentos SITAS';
  if (modalCat) modalCat.textContent = subtitle || 'Galería';
  if (modalImg) {
    modalImg.src = imgUrl;
    modalImg.style.display = 'block';
  }
  if (modalText) {
    modalText.textContent = '';
    modalText.style.display = 'none';
  }

  modal.style.display = 'flex';

  const closeModal = () => {
    modal.classList.remove('modal-gallery-mode');
    modal.style.display = 'none';
  };

  if (btnClose) btnClose.onclick = closeModal;
  modal.onclick = (e) => {
    if (e.target === modal) closeModal();
  };
};

// Cerrar modales con la tecla Escape
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const articleModal = document.getElementById('article-modal');
    if (articleModal && articleModal.style.display !== 'none') {
      articleModal.classList.remove('modal-gallery-mode');
      articleModal.style.display = 'none';
    }
    const h2hModal = document.getElementById('h2h-modal');
    if (h2hModal && h2hModal.style.display !== 'none') {
      h2hModal.style.display = 'none';
    }
  }
});

/**
 * Carga y configuración de la sección de Transmisiones de YouTube (@sitascesto)
 */
async function loadStreamsSection() {
  const iframe = document.getElementById('stream-video-iframe');
  const recentList = document.getElementById('stream-recent-list');
  const currentTitle = document.getElementById('stream-current-title');
  const directLink = document.getElementById('stream-yt-direct-link');
  const categoryPill = document.getElementById('stream-category-pill');
  const statusPill = document.getElementById('stream-status-pill');

  if (!iframe && !recentList) return;

  let streamData = {
    channel_url: "https://www.youtube.com/@sitascesto",
    streams_url: "https://www.youtube.com/@sitascesto/streams",
    channel_name: "Cestoball SITAS",
    handle: "@sitascesto",
    latest_video_id: "W7RW6GS4KlM",
    videos: [
      {
        id: "W7RW6GS4KlM",
        title: "Cestoball SITAS está en vivo",
        badge: "MÁS RECIENTE",
        category: "Transmisión Oficial"
      },
      {
        id: "3jxs-_BKc_U",
        title: "Cestoball | Sitas (1) vs Velez (0) | Sub 20 | Semifinal vuelta",
        badge: "PLAYOFF / DEFINICIÓN",
        category: "Categoría Sub-20"
      },
      {
        id: "oJhDWHlyZvs",
        title: "Cestoball | Sitas (0) vs Velez (1) | Maxi 30 | Semifinal vuelta Copa de Plata Torneo Clausura 2026",
        badge: "PLAYOFF / DEFINICIÓN",
        category: "Transmisión Oficial"
      },
      {
        id: "y154fKgzTfo",
        title: "Cestoball | Sitas B vs Ciudad B | Sub 20 | Puesto 9° al 11° | Torneo Clausura 2026",
        badge: "TRANSMISIÓN",
        category: "Categoría Sub-20"
      },
      {
        id: "6nCQ7jRHlu4",
        title: "Cestoball | Sitas vs Hacoaj | Sub 17 | Cuartos de Final Torneo Clausura 2026",
        badge: "PLAYOFF / DEFINICIÓN",
        category: "Categoría Sub-17"
      }
    ]
  };

  try {
    const res = await fetch('streams.json');
    if (res.ok) {
      const json = await res.json();
      if (json && json.videos && json.videos.length > 0) {
        streamData = json;
      }
    }
  } catch (e) {
    // Fallback por defecto si no está disponible streams.json
  }

  function selectStream(video, btnEl, autoplay = false) {
    if (!video || !video.id) return;

    if (iframe) {
      const targetSrc = `https://www.youtube.com/embed/${video.id}?rel=0${autoplay ? '&autoplay=1' : ''}`;
      const currentSrc = iframe.getAttribute('src') || iframe.src || '';
      if (autoplay || !currentSrc.includes(video.id)) {
        iframe.src = targetSrc;
      }
      iframe.title = `${video.title || 'Transmisión en vivo'} - Cestoball SITAS`;
    }
    if (currentTitle) {
      currentTitle.textContent = video.title || 'Cestoball SITAS — Transmisión en Vivo';
    }
    if (directLink) {
      directLink.href = `https://www.youtube.com/watch?v=${video.id}`;
    }
    if (categoryPill) {
      categoryPill.textContent = video.category || 'Transmisión Oficial';
    }
    if (statusPill && video.badge) {
      statusPill.innerHTML = `<i data-lucide="radio"></i> ${escapeHtml(video.badge)}`;
    }

    if (recentList) {
      recentList.querySelectorAll('.stream-item-btn').forEach(b => b.classList.remove('active-stream'));
      if (btnEl) btnEl.classList.add('active-stream');
    }

    if (window.lucide) {
      window.lucide.createIcons();
    }
  }

  if (recentList && streamData.videos && streamData.videos.length > 0) {
    recentList.innerHTML = streamData.videos.map((v, idx) => {
      const safeId = (v.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
      const safeTitle = escapeHtml(v.title);
      const safeBadge = escapeHtml(v.badge || 'TRANSMISIÓN');
      return `
      <button type="button" class="stream-item-btn ${idx === 0 ? 'active-stream' : ''}" data-vid="${safeId}" title="${safeTitle}">
        <div class="stream-item-thumb">
          <img src="https://i.ytimg.com/vi/${safeId}/mqdefault.jpg" alt="${safeTitle}" loading="lazy" onerror="this.style.display='none'">
          <div class="stream-item-thumb-icon">
            <i data-lucide="play" class="thumb-icon-play"></i>
          </div>
        </div>
        <div class="stream-item-info">
          <span class="stream-item-badge">${safeBadge}</span>
          <span class="stream-item-title">${safeTitle}</span>
        </div>
      </button>
    `;
    }).join('');

    const buttons = recentList.querySelectorAll('.stream-item-btn');
    buttons.forEach((btn, index) => {
      btn.addEventListener('click', () => {
        selectStream(streamData.videos[index], btn, true);
      });
    });

    // Cargar automáticamente en el reproductor principal el video más reciente (sin autoplay forzado)
    const firstVideo = streamData.videos[0];
    if (firstVideo) {
      selectStream(firstVideo, buttons[0], false);
    }
  }

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

// ==========================================================================
// SECCIÓN: PODIOS HISTÓRICOS & SELECCIÓN CAPITAL (ARGENTINOS)
// ==========================================================================
async function loadPodiumsSection() {
  const clubContainer = document.getElementById('podiums-club-container');
  const argentinosGrid = document.getElementById('podiums-argentinos-grid');
  if (!clubContainer && !argentinosGrid) return;

  let podiumsData = null;
  try {
    const res = await fetch('podiums.json');
    if (res.ok) {
      podiumsData = await res.json();
    }
  } catch (e) {
    console.error('Error cargando podiums.json:', e);
  }

  if (!podiumsData) {
    if (clubContainer) {
      clubContainer.innerHTML = `
        <div class="podiums-empty-state">
          <i data-lucide="award" style="width: 32px; height: 32px;"></i>
          <p>No se pudieron cargar los podios históricos en este momento.</p>
        </div>
      `;
    }
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  const allClub = podiumsData.club_podiums || [];
  const allArgentinos = podiumsData.argentinos || [];
  const seasons = [...(podiumsData.seasons || ['2026'])].sort((a, b) => Number(b) - Number(a));

  const podiumState = {
    season: seasons[0] || '2026',
    compGroup: 'ALL',
    category: 'ALL',
    onlyTop3: false,
    viewMode: 'matrix', // 'matrix' | 'list'
  };

  const seasonPillsEl = document.getElementById('podiums-season-pills');
  const viewSwitcherEl = document.getElementById('podiums-view-switcher');
  const compSelectEl = document.getElementById('podiums-comp-select');
  const catSelectEl = document.getElementById('podiums-category-select');
  const onlyTop3El = document.getElementById('podiums-only-top3');

  const countGoldEl = document.getElementById('podium-count-gold');
  const countSilverEl = document.getElementById('podium-count-silver');
  const countBronzeEl = document.getElementById('podium-count-bronze');
  const countTotalEl = document.getElementById('podium-count-total');
  const liveNoteEl = document.getElementById('podium-live-note');
  const argSeasonIndEl = document.getElementById('argentinos-season-indicator');

  const MATRIX_ROW_ORDER = [
    'PRIMERA A',
    'PRIMERA B',
    'PRIMERA MASCULINO',
    'SUB 20',
    'SUB 20 (SITAS B)',
    'SUB 17',
    'SUB 17 FLEX',
    'SUB 14',
    'SUB 14 FLEX',
    'SUB 12',
    'MAXI 30',
  ];

  function formatCategoryTitle(cat) {
    if (!cat) return '';
    return String(cat)
      .toLowerCase()
      .replace(/(^|\s|\()([a-záéíóúñ])/g, (_, p1, p2) => p1 + p2.toUpperCase())
      .replace(/\bSitas\b/g, 'SITAS');
  }

  function normalizeMatrixCategoryKey(entryOrCat) {
    if (entryOrCat && typeof entryOrCat === 'object') {
      const compU = String(entryOrCat.competition || '').toUpperCase();
      const rawU = String(entryOrCat.raw_category || entryOrCat.category || '').toUpperCase().replace(/["']/g, '');
      if (compU.includes('FEDERAL') || rawU.includes('FEDERAL') || /\bMAYORES\s+B\b/.test(rawU)) {
        return 'PRIMERA B';
      }
      const catU = String(entryOrCat.category || '').trim().toUpperCase().replace(/["']/g, '');
      if (catU === 'MAYORES FEMENINA' || catU === 'MAYORES FEMENINO' || catU === 'MAYORES A' || catU === 'MAYORES') {
        return 'PRIMERA A';
      }
      if (catU.includes('CADET')) return 'SUB 17';
      if (catU.includes('INFANTIL')) return 'SUB 14';
      if (catU === 'MINI') return 'SUB 12';
      return catU;
    }
    const u = String(entryOrCat || '').trim().toUpperCase().replace(/["']/g, '');
    if (u.includes('FEDERAL') || /\bMAYORES\s+B\b/.test(u)) return 'PRIMERA B';
    if (u === 'MAYORES FEMENINA' || u === 'MAYORES FEMENINO' || u === 'MAYORES A' || u === 'MAYORES') return 'PRIMERA A';
    if (u.includes('CADET')) return 'SUB 17';
    if (u.includes('INFANTIL')) return 'SUB 14';
    if (u === 'MINI') return 'SUB 12';
    return u;
  }

  function getRankTierClass(entry) {
    if (entry.status === 'en_curso') return 'status-live';
    if (entry.status === 'pendiente' || entry.position === null || entry.position === undefined) return 'rank-low';
    const pos = Number(entry.position);
    const isMain = entry.is_main_podium !== false && !entry.is_secondary_cup;
    if (isMain && pos === 1) return 'rank-1';
    if (isMain && pos === 2) return 'rank-2';
    if (isMain && pos === 3) return 'rank-3';
    const cupU = String(entry.cup || '').toUpperCase();
    if (cupU.includes('PLATA') || pos <= 5) return 'rank-mid';
    return 'rank-low';
  }

  function renderRankBadge(entry, compact = false) {
    const cls = compact ? ' compact' : '';
    if (entry.status === 'en_curso') {
      const partial = entry.partial_position ? ` · #${entry.partial_position}` : '';
      return `<span class="podium-rank-badge badge-live${cls}">⚡ En curso${partial}</span>`;
    }
    if (entry.status === 'pendiente' || entry.position === null || entry.position === undefined) {
      return `<span class="podium-rank-badge badge-other${cls}">⏳ Pendiente</span>`;
    }
    const pos = Number(entry.position);
    const isMain = entry.is_main_podium !== false && !entry.is_secondary_cup;
    if (pos === 1 && isMain) return `<span class="podium-rank-badge badge-1${cls}">🥇 1° Campeón</span>`;
    if (pos === 2 && isMain) return `<span class="podium-rank-badge badge-2${cls}">🥈 2° Subcampeón</span>`;
    if (pos === 3 && isMain) return `<span class="podium-rank-badge badge-3${cls}">🥉 3° Puesto</span>`;
    const cupU = String(entry.cup || '').toUpperCase();
    const badgeColor = cupU.includes('PLATA') || pos <= 5 ? 'badge-mid' : 'badge-low';
    return `<span class="podium-rank-badge ${badgeColor}${cls}">${pos}° Puesto</span>`;
  }

  function renderCupTag(entry, showCompIfClasif = false) {
    const cup = entry.cup || '';
    const cupU = cup.toUpperCase();
    if (entry.scope === 'NACIONAL') {
      return `<span class="podium-meta-tag tag-nacional">${escapeHtml(entry.competition)}</span>`;
    }
    if (showCompIfClasif && entry.competition_group === 'CLASIFICATORIO') {
      const compLabel = entry.competition && entry.competition.length > 14 ? entry.competition : (entry.cup && entry.cup.toUpperCase().includes('CLASIF') ? entry.cup : entry.competition || 'Clasificatorio');
      return `<span class="podium-meta-tag tag-oro">${escapeHtml(compLabel)}</span>`;
    }
    if (cupU.includes('ORO')) {
      return `<span class="podium-meta-tag tag-oro">Copa de Oro</span>`;
    }
    if (cupU.includes('PLATA')) {
      return `<span class="podium-meta-tag tag-plata">Copa de Plata</span>`;
    }
    if (cupU.includes('BRONCE')) {
      return `<span class="podium-meta-tag tag-bronce">Copa de Bronce</span>`;
    }
    if (cup) {
      return `<span class="podium-meta-tag">${escapeHtml(cup)}</span>`;
    }
    return '';
  }

  function jumpToTournamentById(tournamentId) {
    if (!tournamentId || !state.data || !state.data.tournaments) return;
    const t = state.data.tournaments.find((item) => item.id === tournamentId);
    if (!t) return;

    const targetScope = isNationalTournament(t) ? 'NACIONAL' : 'METRO';
    state.currentScope = targetScope;
    state.selectedSeason = t.season || state.selectedSeason;
    state.selectedCategory = t.category || state.selectedCategory;
    if (t.edition) state.selectedEdition = t.edition;

    if (DOM.scopeTabMetro) DOM.scopeTabMetro.classList.toggle('active', targetScope === 'METRO');
    if (DOM.scopeTabNacional) DOM.scopeTabNacional.classList.toggle('active', targetScope === 'NACIONAL');

    populateCategories();
    selectTournament(t.id);

    const phases = t.phases || [];
    const preferredIdx = phases.findIndex((p) => {
      const n = (p.name || '').toUpperCase();
      return n.includes('POSICIONES FINALES') || n.includes('ORO') || n.includes('1º - 4º') || n.includes('1° - 4°') || n.includes('1°- 4°');
    });
    if (preferredIdx >= 0) {
      state.selectedPhaseIndex = preferredIdx;
      renderPhases(t);
      renderPhaseData(t);
    }

    const sectionEl = document.getElementById('section-tournaments');
    if (sectionEl) {
      sectionEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function renderFilterControls() {
    if (seasonPillsEl) {
      seasonPillsEl.innerHTML = seasons
        .map(
          (s) =>
            `<button type="button" class="podium-pill ${String(podiumState.season) === String(s) ? 'active' : ''}" data-season="${escapeHtml(s)}">${escapeHtml(s)}</button>`
        )
        .join('');

      seasonPillsEl.querySelectorAll('.podium-pill').forEach((btn) => {
        btn.addEventListener('click', () => {
          podiumState.season = btn.dataset.season;
          renderFilterControls();
          renderAll();
        });
      });
    }

    if (viewSwitcherEl && !viewSwitcherEl._podiumBound) {
      viewSwitcherEl._podiumBound = true;
      viewSwitcherEl.querySelectorAll('.podium-view-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          podiumState.viewMode = btn.dataset.view || 'matrix';
          viewSwitcherEl.querySelectorAll('.podium-view-btn').forEach((b) => {
            const isAct = b.dataset.view === podiumState.viewMode;
            b.classList.toggle('active', isAct);
            b.setAttribute('aria-selected', String(isAct));
          });
          renderClubPodiums();
        });
      });
    }

    if (compSelectEl) {
      const seasonClubs = allClub.filter((e) => String(e.season) === String(podiumState.season));
      const COMP_LABELS = {
        APERTURA: 'Apertura',
        CLAUSURA: 'Clausura',
        ANUAL: 'Torneo Anual',
        TRANSICION: 'Torneo Transición',
        LIGAS: 'Ligas Nacionales / Federal',
        CLASIFICATORIO: 'Clasificatorio',
        BEACH: 'Beach Cesto',
        OTROS: 'Otros',
      };
      const availableGroups = Object.keys(COMP_LABELS).filter((g) => seasonClubs.some((e) => e.competition_group === g));
      if (podiumState.compGroup !== 'ALL' && !availableGroups.includes(podiumState.compGroup)) {
        podiumState.compGroup = 'ALL';
      }
      compSelectEl.innerHTML =
        `<option value="ALL">Todos los torneos</option>` +
        availableGroups
          .map((g) => `<option value="${g}" ${podiumState.compGroup === g ? 'selected' : ''}>${escapeHtml(COMP_LABELS[g])}</option>`)
          .join('');

      if (!compSelectEl._podiumBound) {
        compSelectEl._podiumBound = true;
        compSelectEl.addEventListener('change', () => {
          podiumState.compGroup = compSelectEl.value;
          renderAll();
        });
      }
    }

    if (catSelectEl && catSelectEl.options.length <= 1) {
      const uniqueCatKeys = [];
      allClub.forEach((e) => {
        const k = normalizeMatrixCategoryKey(e);
        if (k && !uniqueCatKeys.includes(k)) uniqueCatKeys.push(k);
      });
      uniqueCatKeys.sort((a, b) => {
        const ia = MATRIX_ROW_ORDER.indexOf(a);
        const ib = MATRIX_ROW_ORDER.indexOf(b);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });
      catSelectEl.innerHTML =
        `<option value="ALL">Todas las categorías</option>` +
        uniqueCatKeys
          .map((k) => {
            const label =
              k === 'PRIMERA A'
                ? 'Primera A / Liga Nacional'
                : k === 'PRIMERA B'
                  ? 'Primera B / Liga Federal'
                  : formatCategoryTitle(k);
            return `<option value="${escapeHtml(k)}">${escapeHtml(label)}</option>`;
          })
          .join('');

      catSelectEl.addEventListener('change', () => {
        podiumState.category = catSelectEl.value;
        renderAll();
      });
    }

    if (onlyTop3El && !onlyTop3El._podiumBound) {
      onlyTop3El._podiumBound = true;
      onlyTop3El.addEventListener('change', () => {
        podiumState.onlyTop3 = onlyTop3El.checked;
        renderAll();
      });
    }
  }

  function renderMatrixCellItems(entries, isAperturaCol = false) {
    if (!entries || entries.length === 0) {
      return `<span class="matrix-empty-dash">—</span>`;
    }
    return `<div class="matrix-cell-stack">` + entries.map((e) => {
      const rankCls = getRankTierClass(e);
      const clickAttr = e.tournament_id ? `data-tid="${e.tournament_id}" title="Ver detalle del torneo"` : '';
      const clickCls = e.tournament_id ? ' clickable' : '';

      return `
        <div class="matrix-cell-item ${rankCls}${clickCls}" ${clickAttr}>
          <div class="matrix-cell-top">
            ${renderRankBadge(e, true)}
            ${renderCupTag(e, isAperturaCol)}
          </div>
          <div class="matrix-cell-detail">${escapeHtml(e.detail || e.note || 'Resultado oficial')}</div>
        </div>
      `;
    }).join('') + `</div>`;
  }

  function renderMatrixView(displayList) {
    const bySeason = new Map();
    displayList.forEach((e) => {
      const s = String(e.season);
      if (!bySeason.has(s)) bySeason.set(s, []);
      bySeason.get(s).push(e);
    });

    let html = '';

    bySeason.forEach((seasonEntries, seasonKey) => {
      const sGold = seasonEntries.filter((e) => e.is_main_podium && e.position === 1).length;
      const sSilver = seasonEntries.filter((e) => e.is_main_podium && e.position === 2).length;
      const sBronze = seasonEntries.filter((e) => e.is_main_podium && e.position === 3).length;

      // Columnas dinámicas según las competencias reales de la temporada (ej. 2021 Transición/Beach, 2019 Anual)
      const hasGroup = (g) => seasonEntries.some((e) => e.competition_group === g);
      const cols = [];
      if (podiumState.compGroup === 'ALL') {
        if (hasGroup('APERTURA') || hasGroup('CLASIFICATORIO')) {
          cols.push({ key: 'apertura', label: 'Torneo Apertura', isApertura: true });
        }
        if (hasGroup('CLAUSURA')) {
          cols.push({ key: 'clausura', label: 'Torneo Clausura', isApertura: false });
        }
        if (hasGroup('ANUAL')) {
          cols.push({ key: 'anual', label: 'Torneo Anual', isApertura: false });
        }
        if (hasGroup('TRANSICION')) {
          cols.push({ key: 'transicion', label: 'Torneo Transición', isApertura: false });
        }
        if (hasGroup('LIGAS')) {
          cols.push({ key: 'ligas', label: 'Ligas Nacionales / Federal', isApertura: false });
        }
        if (hasGroup('BEACH')) {
          cols.push({ key: 'beach', label: 'Beach Cesto', isApertura: false });
        }
        if (hasGroup('OTROS')) {
          cols.push({ key: 'otros', label: 'Otras Competencias', isApertura: false });
        }
        if (cols.length === 0) {
          cols.push({ key: 'apertura', label: 'Torneo Apertura', isApertura: true });
        }
      } else {
        const singleMap = {
          APERTURA: { key: 'apertura', label: 'Torneo Apertura', isApertura: true },
          CLASIFICATORIO: { key: 'apertura', label: 'Clasificatorio', isApertura: true },
          CLAUSURA: { key: 'clausura', label: 'Torneo Clausura', isApertura: false },
          ANUAL: { key: 'anual', label: 'Torneo Anual', isApertura: false },
          TRANSICION: { key: 'transicion', label: 'Torneo Transición', isApertura: false },
          LIGAS: { key: 'ligas', label: 'Ligas Nacionales / Federal', isApertura: false },
          BEACH: { key: 'beach', label: 'Beach Cesto', isApertura: false },
          OTROS: { key: 'otros', label: 'Otras Competencias', isApertura: false },
        };
        cols.push(singleMap[podiumState.compGroup] || { key: 'otros', label: podiumState.compGroup, isApertura: false });
      }

      // Agrupar por categoría normalizada
      const rowsMap = new Map();
      seasonEntries.forEach((e) => {
        const key = normalizeMatrixCategoryKey(e);
        if (!rowsMap.has(key)) {
          rowsMap.set(key, {
            key,
            apertura: [],
            clausura: [],
            anual: [],
            transicion: [],
            ligas: [],
            beach: [],
            otros: [],
          });
        }
        const row = rowsMap.get(key);
        const cg = e.competition_group;
        if (cg === 'LIGAS') row.ligas.push(e);
        else if (cg === 'CLAUSURA') row.clausura.push(e);
        else if (cg === 'APERTURA' || cg === 'CLASIFICATORIO') row.apertura.push(e);
        else if (cg === 'ANUAL') row.anual.push(e);
        else if (cg === 'TRANSICION') row.transicion.push(e);
        else if (cg === 'BEACH') row.beach.push(e);
        else row.otros.push(e);
      });

      const sortedRows = Array.from(rowsMap.values()).sort((a, b) => {
        const ia = MATRIX_ROW_ORDER.indexOf(a.key);
        const ib = MATRIX_ROW_ORDER.indexOf(b.key);
        if (ia !== ib) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        return a.key.localeCompare(b.key);
      });

      html += `
        <div class="podiums-season-block">
          <div class="podiums-season-header">
            <h3 class="podiums-season-title">
              <span class="podiums-season-year-tag">${escapeHtml(seasonKey)}</span>
              Cuadro de Honor — Temporada ${escapeHtml(seasonKey)}
            </h3>
            <div class="podiums-season-summary">
              <span>🥇 ${sGold}</span>
              <span>·</span>
              <span>🥈 ${sSilver}</span>
              <span>·</span>
              <span>🥉 ${sBronze}</span>
            </div>
          </div>

          <div class="podiums-table-card">
            <div class="podiums-table-scroll">
              <table class="podiums-matrix-table">
                <thead>
                  <tr>
                    <th class="col-cat">Categoría</th>
                    ${cols.map((c) => `<th>${escapeHtml(c.label)}</th>`).join('')}
                  </tr>
                </thead>
                <tbody>
      `;

      sortedRows.forEach((r) => {
        r.apertura.sort((a, b) => (a.competition_group === 'APERTURA' ? 0 : 1) - (b.competition_group === 'APERTURA' ? 0 : 1));
        const subLabel =
          r.key === 'PRIMERA A' && r.ligas.length > 0
            ? 'Liga Nacional Mayores'
            : r.key === 'PRIMERA B' && r.ligas.length > 0
              ? (r.ligas.some((l) => String(l.competition || '').toUpperCase().includes('FEDERAL')) ? 'Liga Federal Mayores' : 'Liga Nacional B')
              : '';

        html += `
          <tr>
            <td class="col-cat">
              ${escapeHtml(formatCategoryTitle(r.key))}
              ${subLabel ? `<span class="matrix-cat-sub">${escapeHtml(subLabel)}</span>` : ''}
            </td>
            ${cols.map((c) => `<td class="col-comp">${renderMatrixCellItems(r[c.key], c.isApertura)}</td>`).join('')}
          </tr>
        `;
      });

      html += `
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;
    });

    return html;
  }

  function renderListView(displayList) {
    let html = `
      <div class="podiums-table-card">
        <div class="podiums-table-scroll">
          <table class="podiums-list-table">
            <thead>
              <tr>
                <th>Categoría</th>
                <th>Torneo</th>
                <th>Copa / Fase</th>
                <th>Posición</th>
                <th>Definición</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
    `;

    displayList.forEach((e) => {
      const tier = getRankTierClass(e);
      const rowCls = tier ? `row-${tier}` : '';
      const clickAttr = e.tournament_id ? `data-tid="${e.tournament_id}"` : '';
      const clickCls = e.tournament_id ? ' clickable-row' : '';

      html += `
        <tr class="${rowCls}${clickCls}" ${clickAttr}>
          <td class="td-cat-bold">${escapeHtml(formatCategoryTitle(e.category))}</td>
          <td>${escapeHtml(e.competition)}</td>
          <td>${renderCupTag(e, false) || '—'}</td>
          <td>${renderRankBadge(e, true)}</td>
          <td class="td-detail-muted">${escapeHtml(e.detail || e.note || '—')}</td>
          <td>${e.tournament_id ? `<span class="podium-row-go">Ver →</span>` : ''}</td>
        </tr>
      `;
    });

    html += `
            </tbody>
          </table>
        </div>
      </div>
    `;
    return html;
  }

  function renderClubPodiums() {
    const baseFiltered = allClub.filter((e) => {
      if (String(e.season) !== String(podiumState.season)) return false;
      if (podiumState.compGroup !== 'ALL' && e.competition_group !== podiumState.compGroup) return false;
      if (podiumState.category !== 'ALL' && normalizeMatrixCategoryKey(e) !== podiumState.category) return false;
      return true;
    });

    // Medallero siempre calculado sobre podios oficiales finalizados del filtro actual (excluyendo Argentinos)
    const goldCount = baseFiltered.filter((e) => e.is_main_podium && Number(e.position) === 1).length;
    const silverCount = baseFiltered.filter((e) => e.is_main_podium && Number(e.position) === 2).length;
    const bronzeCount = baseFiltered.filter((e) => e.is_main_podium && Number(e.position) === 3).length;
    const liveCount = baseFiltered.filter((e) => e.status === 'en_curso').length;

    if (countGoldEl) countGoldEl.textContent = goldCount;
    if (countSilverEl) countSilverEl.textContent = silverCount;
    if (countBronzeEl) countBronzeEl.textContent = bronzeCount;
    if (countTotalEl) countTotalEl.textContent = goldCount + silverCount + bronzeCount;
    if (liveNoteEl) {
      liveNoteEl.textContent = liveCount > 0 ? `⚡ ${liveCount} ${liveCount === 1 ? 'definición en curso' : 'definiciones en curso'}` : 'Torneos finalizados';
    }

    const displayList = podiumState.onlyTop3
      ? baseFiltered.filter((e) => e.is_main_podium && Number(e.position) >= 1 && Number(e.position) <= 3)
      : baseFiltered;

    if (!clubContainer) return;

    if (displayList.length === 0) {
      clubContainer.innerHTML = `
        <div class="podiums-empty-state">
          <i data-lucide="filter-x" style="width: 32px; height: 32px;"></i>
          <p>No hay resultados registrados para los filtros seleccionados.</p>
        </div>
      `;
      if (window.lucide) window.lucide.createIcons();
      return;
    }

    clubContainer.innerHTML =
      podiumState.viewMode === 'list' ? renderListView(displayList) : renderMatrixView(displayList);

    clubContainer.querySelectorAll('[data-tid]').forEach((el) => {
      el.addEventListener('click', () => {
        const tid = Number(el.dataset.tid);
        if (tid) jumpToTournamentById(tid);
      });
    });

    if (window.lucide) window.lucide.createIcons();
  }

  function renderArgentinosSubsection() {
    if (!argentinosGrid) return;

    const filteredArg = allArgentinos.filter((a) => String(a.season) === String(podiumState.season));

    if (argSeasonIndEl) {
      argSeasonIndEl.textContent = `Temporada ${podiumState.season}`;
    }

    if (filteredArg.length === 0) {
      argentinosGrid.innerHTML = `
        <div class="podiums-empty-state">
          <i data-lucide="users" style="width: 28px; height: 28px;"></i>
          <p>No hay participaciones en Campeonatos Argentinos cargadas para la temporada ${escapeHtml(podiumState.season)}.</p>
        </div>
      `;
      if (window.lucide) window.lucide.createIcons();
      return;
    }

    const hasAnyRoster = filteredArg.some(
      (a) =>
        (Array.isArray(a.players) && a.players.length > 0) ||
        (Array.isArray(a.staff) && a.staff.length > 0) ||
        Boolean((a.note || '').trim())
    );

    let html = `
      <div class="podiums-table-scroll">
        <table class="argentinos-table">
          <thead>
            <tr>
              <th>Categoría</th>
              <th>Resultado</th>
              <th>Definición</th>
              ${hasAnyRoster ? `<th>Representantes de SITAS convocados</th>` : ''}
              <th></th>
            </tr>
          </thead>
          <tbody>
    `;

    filteredArg.forEach((a) => {
      const players = Array.isArray(a.players) ? a.players : [];
      const staff = Array.isArray(a.staff) ? a.staff : [];
      const hasPeople = players.length > 0 || staff.length > 0;

      const playersHtml = players
        .map((p) => {
          if (typeof p === 'string') {
            return `<span class="argentino-player-pill"><span>${escapeHtml(p)}</span></span>`;
          }
          const roleHtml = p.role ? `<span class="argentino-player-role">${escapeHtml(p.role)}</span>` : '';
          return `<span class="argentino-player-pill"><span>${escapeHtml(p.name || '')}</span>${roleHtml}</span>`;
        })
        .join('');

      const staffHtml = staff
        .map((s) => {
          if (typeof s === 'string') {
            return `<span class="argentino-player-pill staff-pill"><span>${escapeHtml(s)}</span><span class="argentino-player-role">CT</span></span>`;
          }
          const roleHtml = `<span class="argentino-player-role">${escapeHtml(s.role || 'CT')}</span>`;
          return `<span class="argentino-player-pill staff-pill"><span>${escapeHtml(s.name || '')}</span>${roleHtml}</span>`;
        })
        .join('');

      const rosterHtml = hasPeople
        ? `<div class="argentino-players-list">${playersHtml}${staffHtml}</div>`
        : a.note
          ? `<span class="argentino-roster-note">${escapeHtml(a.note)}</span>`
          : `<span class="matrix-empty-dash">—</span>`;

      html += `
        <tr>
          <td class="arg-cat-cell">
            ${escapeHtml(formatCategoryTitle(a.category))}
            ${a.venue ? `<span class="arg-venue-sub">📍 ${escapeHtml(a.venue)}</span>` : ''}
          </td>
          <td>${renderRankBadge(a, true)}</td>
          <td class="arg-detail-cell">${escapeHtml(a.final_detail || '—')}</td>
          ${hasAnyRoster ? `<td class="arg-roster-cell">${rosterHtml}</td>` : ''}
          <td>
            ${
              a.tournament_id
                ? `<button type="button" class="argentino-view-btn" data-tid="${a.tournament_id}">Ver <i data-lucide="arrow-right" style="width:13px;height:13px;"></i></button>`
                : ''
            }
          </td>
        </tr>
      `;
    });

    html += `
          </tbody>
        </table>
      </div>
    `;

    argentinosGrid.innerHTML = html;

    argentinosGrid.querySelectorAll('.argentino-view-btn[data-tid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = Number(btn.dataset.tid);
        if (tid) jumpToTournamentById(tid);
      });
    });

    if (window.lucide) window.lucide.createIcons();
  }

  function renderAll() {
    renderClubPodiums();
    renderArgentinosSubsection();
  }

  renderFilterControls();
  renderAll();
}

// Boot
window.addEventListener('DOMContentLoaded', init);

