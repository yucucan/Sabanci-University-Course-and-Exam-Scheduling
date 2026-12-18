/* Defterdar UI Enhancements: Light/Dark theme toggle, EN/TR localization, and live sidebar badges. */
import { afterRender, beforeRender, data, render } from './app.ts';
import { scheduleIssues } from './staff.ts';
import { examIsAssigned } from './exams.ts';

(function () {
  const THEME_KEY = 'defterdar-theme';
  const LANG_KEY = 'defterdar-lang';

  const TR: Record<string, string> = {
    skip: 'İçeriğe geç',
    'nav.group.overview': 'Genel Bakış & Veritabanı',
    'nav.group.timetable': 'Ders Programı & Derslikler',
    'nav.group.exams': 'Sınavlar',
    'nav.group.catalog': 'Katalog & Kurallar',
    'nav.group.support': 'Destek',
    'nav.overview': 'Genel Bakış',
    'nav.general': 'Genel Ayarlar',
    'nav.semesters': 'Paylaşılan dönemler',
    'nav.timetable': 'Haftalık ders programı',
    'nav.planning': 'Planlama & Onarım',
    'nav.occupancy': 'Derslik doluluğu',
    'nav.issues': 'Program kontrolleri',
    'nav.exams': 'Sınavlar & Gözetmenler',
    'nav.examAlloc': 'Sınav yeri ve saati ata',
    'nav.courses': 'Dersler',
    'nav.classrooms': 'Derslikler',
    'nav.instructors': 'Öğretim elemanları',
    'nav.rules': 'Rol & Blok Kuralları',
    'nav.feedback': 'İyileştirmeler ve hatalar',
    'nav.help': 'Kılavuz',
    'sidebar.guideLink': 'İlk kez mi buradasınız? Kılavuzu açın →',
    'header.subtitle': 'Ders, derslik ve sınav planlama',
    'header.undo': 'Geri Al',
    'header.spreadsheets': 'E-Tablolar',
    'header.data': 'Veri ▾',
    'header.importJson': 'JSON İçe Aktar',
    'header.exportJson': 'JSON Dışa Aktar',
    'header.reset': 'Varsayılan veriyi geri yükle',
    'footer.sub': 'Ders, derslik ve sınav planlama',
    'overview.heading': 'Planlama ve kapasite özeti',
    'overview.sub': 'Sabancı Üniversitesi için güncel akademik ders programı, derslik envanteri ve sınav hazırlığı.',
    'overview.tabOverview': 'Genel Bakış',
    'overview.tabTimetable': 'Haftalık Program (:40)',
    'hero.title': 'Ders, Derslik ve Sınav Planlama',
    'hero.ctaTimetable': 'Haftalık Programı Aç →',
    'hero.ctaPlanning': 'Planlama & Onarım (HiGHS)',
    'hero.ctaExams': 'Sınavlar & Gözetmenler',
    'hero.miniTitle': 'HAFTALIK DERSLİK YOĞUNLUĞU (:40)',
    'hero.peak': 'zirve',
    'overview.checksTitle': 'Program ve fizibilite kontrolleri',
    'overview.allChecks': 'Tüm kontroller →',
    'overview.quickTitle': 'Hızlı çalışma alanı işlemleri',
    'overview.sharedDb': 'HiGHS + PostgreSQL →'
  };

  const EXACT_TR: Record<string, string> = {
    // Page headings & subtitles
    'General': 'Genel Ayarlar',
    'Weekly timetable': 'Haftalık ders programı',
    'Focus on a classroom, instructor, or course to inspect and edit its weekly schedule directly.': 'Haftalık programını doğrudan incelemek ve düzenlemek için bir derslik, öğretim elemanı veya ders seçin.',
    'Room occupancy': 'Derslik doluluğu',
    'Classrooms': 'Derslikler',
    'Courses': 'Dersler',
    'Teaching staff': 'Öğretim elemanları',
    'Scheduling rules': 'Planlama kuralları',
    'Schedule checks & feasibility verification': 'Program kontrolleri ve fizibilite doğrulaması',
    'Schedule review': 'Program inceleme ve onarım',
    'Exams': 'Sınavlar',
    'Allocate rooms and times': 'Sınav yeri ve saati ata',
    'Improvements and bugs': 'İyileştirmeler ve hatalar',
    'Defterdar guide': 'Defterdar kılavuzu',
    'Shared semesters': 'Paylaşılan dönemler',
    // Timetable Studio & Common Buttons
    'Classroom Timetable': 'Derslik Programı',
    'Instructor Timetable': 'Öğretim Elemanı Programı',
    'Course Timetable': 'Ders Programı',
    'All-Campus': 'Tüm Kampüs',
    'Clear filters': 'Filtreleri temizle',
    'Print timetable': 'Programı yazdır',
    'Print view': 'Görünümü yazdır',
    'Show weekends': 'Hafta sonlarını göster',
    'Edit Placement': 'Yerleşimi Düzenle',
    'Save placement': 'Yerleşimi kaydet',
    'Unplace time': 'Saati kaldır',
    'Close ×': 'Kapat ×',
    'Save changes': 'Değişiklikleri kaydet',
    'Cancel': 'İptal',
    'Edit': 'Düzenle',
    'Delete': 'Sil',
    'Open': 'Aç',
    'Schedule': 'Program',
    'Details': 'Detaylar',
    'Review schedule →': 'Programı incele →',
    'Compare capacity →': 'Kapasite karşılaştır →',
    'All checks →': 'Tüm kontroller →',
    'Scheduling and capacity overview': 'Planlama ve kapasite özeti',
    'Live academic timetable, classroom inventory, and exam readiness for Sabancı University.': 'Sabancı Üniversitesi için güncel akademik ders programı, derslik envanteri ve sınav hazırlığı.',
    'Overview': 'Genel Bakış',
    'Weekly Timetable (:40)': 'Haftalık Program (:40)',
    'Course, Classroom & Exam Scheduling': 'Ders, Derslik ve Sınav Planlama',
    'Open Weekly Timetable →': 'Haftalık Programı Aç →',
    'Schedule & Repair (HiGHS)': 'Planlama & Onarım (HiGHS)',
    'Exams & Proctors': 'Sınavlar & Gözetmenler',
    'WEEKLY ROOM LOAD (:40 GRID)': 'HAFTALIK DERSLİK YOĞUNLUĞU (:40)',
    'peak': 'zirve',
    'Schedule & feasibility checks': 'Program ve fizibilite kontrolleri',
    'Quick workspace actions': 'Hızlı çalışma alanı işlemleri',
    'HiGHS + PostgreSQL →': 'HiGHS + PostgreSQL →',
    'Active courses': 'Aktif dersler',
    'Booked seat fill': 'Doluluk oranı',
    'Classrooms & labs': 'Derslik & lab',
    'Schedule checks': 'Program kontrolü',
    'Schedule & Repair': 'Planlama & Onarım',
    'Generate placements, run minimal-disruption repair, or compare ways to fit all sessions.': 'Yerleşim oluşturun, en az bozulmayla onarım yapın veya sığdırma yollarını karşılaştırın.',
    'Allocate exam windows, split large rooms, and balance proctor coverage.': 'Sınav pencerelerini atayın, büyük salonları bölün ve gözetmen dağılımını dengeleyin.',
    'Role & Block Studio': 'Rol & Blok Stüdyosu',
    'Configure Coordinator / Team-Taught staff modes and Multi-Section Choice blocks.': 'Koordinatör / Ortak Ders öğretim modlarını ve Çok Şubeli Seçim bloklarını yönetin.',
    'Historical Archive': 'Geçmiş Dönem Arşivi',
    'Load any of the 83 Sabancı BannerWeb semesters (1999–2026) into PostgreSQL.': '83 Sabancı BannerWeb döneminden (1999–2026) istediğinizi PostgreSQL veritabanına yükleyin.',
    'Exam scheduling': 'Sınav planlaması',
    'Manage midterms, finals, and the windows when they can be scheduled.': 'Ara sınavları, finalleri ve planlanabilecekleri zaman aralıklarını yönetin.',
    'Allowed exam windows': 'İzin verilen sınav aralıkları',
    'Exam checks': 'Sınav kontrolleri',
    'awaiting allocation': 'yer bekliyor',
    'All': 'Tümü',
    'Hard conflicts': 'Kesin çakışmalar',
    'Advisories': 'Uyarılar',
    'All findings': 'Tüm bulgular',
    'Show findings': 'Gösterilecek bulgular',
    'Capacity & overlaps': 'Kapasite ve çakışmalar',
    'Travel & turnaround': 'Ulaşım ve geçiş süreleri',
    'Cohort & rule clashes': 'Öğrenci grubu ve kural çakışmaları',
    'Wasted seats & unplaced': 'Boş koltuklar ve yerleşmeyenler',
    'No findings of this kind.': 'Bu türde bulgu yok.',
    'No schedule issues found by these checks.': 'Bu kontroller program sorunu bulmadı.',
    'Open full course record ↗': 'Tam ders kaydını aç ↗',
    'Full room view ↗': 'Tam derslik görünümü ↗',
    'Full staff view ↗': 'Tam öğretim elemanı görünümü ↗',
    'Find rooms': 'Derslik bul',
    'Weekly occupancy': 'Haftalık doluluk',
    'Find teaching staff': 'Öğretim elemanı bul',
    'Weekly staff availability': 'Haftalık personel uygunluğu',
    '+ Add classroom': '+ Derslik ekle',
    '+ Add staff member': '+ Personel ekle',
    'PostgreSQL Live': 'PostgreSQL Canlı',
    'PostgreSQL Ready': 'PostgreSQL Hazır',
    '83 BannerWeb terms →': '83 BannerWeb dönemi →',
    'Local browser workspace': 'Yerel tarayıcı çalışma alanı',
    'Unavailable': 'Uygun değil',
    'Available': 'Uygun',
    'Preferred': 'Tercih edilen',
    'Closed to teaching': 'Derse kapalı',
    'Free': 'Boş',
    'Occupied': 'Dolu',
    'Teaching': 'Derste',
    'Time': 'Saat'
  };

  const DAY_TR: Record<string, string> = {
    Monday: 'Pazartesi', Tuesday: 'Salı', Wednesday: 'Çarşamba', Thursday: 'Perşembe',
    Friday: 'Cuma', Saturday: 'Cumartesi', Sunday: 'Pazar',
    Mon: 'Pzt', Tue: 'Sal', Wed: 'Çar', Thu: 'Per', Fri: 'Cum', Sat: 'Cmt', Sun: 'Paz'
  };

  let currentTheme = 'light';
  let currentLang = 'en';

  try {
    const savedTheme = localStorage.getItem(THEME_KEY);
    if (savedTheme === 'dark' || savedTheme === 'light') currentTheme = savedTheme;
    const savedLang = localStorage.getItem(LANG_KEY);
    if (savedLang === 'tr' || savedLang === 'en') currentLang = savedLang;
  } catch (_) {}

  // React pages translate their own labels with the same table (frontend/src/i18n.ts).
  window.translateDefterdar = (text) => (currentLang === 'tr' && (EXACT_TR[text] || DAY_TR[text])) || text;

  function applyTheme(theme: string) {
    currentTheme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = currentTheme;
    try { localStorage.setItem(THEME_KEY, currentTheme); } catch (_) {}
    const btn = document.getElementById('theme-toggle');
    if (btn) {
      btn.textContent = currentLang === 'tr'
        ? (currentTheme === 'dark' ? '☀ Açık' : '☾ Koyu')
        : (currentTheme === 'dark' ? '☀ Light' : '☾ Dark');
      btn.setAttribute('aria-pressed', String(currentTheme === 'dark'));
    }
  }

  // Print on light colours: dark-theme variables would print light text on white paper.
  window.addEventListener('beforeprint', () => { if (currentTheme === 'dark') document.documentElement.dataset.theme = 'light'; });
  window.addEventListener('afterprint', () => { document.documentElement.dataset.theme = currentTheme; });

  // React pages translate their own text (frontend/src/i18n.ts): changing their DOM would confuse React.
  function swapText(el: HTMLElement, trValue: string) {
    if (!el || el.closest('[data-react-root]')) return;
    if (el.dataset.enOrig === undefined) el.dataset.enOrig = el.textContent;
    el.textContent = currentLang === 'tr' ? trValue : el.dataset.enOrig!;
  }

  // Translate only an element's own text, keeping child elements such as the status dot.
  function swapOwnText(el: HTMLElement, translate: (english: string) => string | undefined) {
    if (el.closest('[data-react-root]')) return;
    const node = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent?.trim());
    if (!node) return;
    if (el.dataset.enText === undefined) el.dataset.enText = node.textContent || '';
    const enText = el.dataset.enText!, english = enText.trim();
    const tr = currentLang === 'tr' ? translate(english) : '';
    node.textContent = tr ? enText.replace(english, tr) : enText;
  }

  function translatePageChrome() {
    document.documentElement.lang = currentLang;
    document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n') || '';
      swapText(el, TR[key] || el.dataset.enOrig || el.textContent || '');
    });
    document.querySelectorAll<HTMLElement>('#lang-toggle button').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.lang === currentLang);
    });
    applyTheme(currentTheme);

    if (currentLang !== 'tr') {
      document.querySelectorAll<HTMLElement>('[data-en-orig]').forEach((el) => {
        el.textContent = el.dataset.enOrig!;
      });
      document.querySelectorAll<HTMLElement>('[data-en-text]').forEach((el) => swapOwnText(el, () => ''));
      return;
    }

    // Translate exact UI labels across all pages
    const exactSelectors = [
      'h1', '.page-heading p', '.section-heading h2', '.section-heading a',
      '.view-switch a', '.view-switch button', '.studio-mode-tabs button',
      '.filter-bar button', '.timetable-summary button', '.actions button',
      '.actions a', '.studio-form-actions button', '.calendar-corner',
      '.db-archive-pill', 'th'
    ];
    document.querySelectorAll<HTMLElement>('.db-pill').forEach((el) => swapOwnText(el, (t) => EXACT_TR[t]));
    document.querySelectorAll<HTMLElement>(exactSelectors.join(',')).forEach((el) => {
      // React pages translate their own text: changing their DOM here would confuse React.
      if (el.children.length > 0 || el.closest('[data-react-root]')) return;
      const txt = (el.textContent || '').trim();
      if (EXACT_TR[txt]) swapText(el, EXACT_TR[txt]);
      else if (DAY_TR[txt]) swapText(el, DAY_TR[txt]);
    });

    // Day headings
    document.querySelectorAll<HTMLElement>('.mini-day, .room-day-heading').forEach((el) => {
      const txt = (el.textContent || '').trim();
      if (DAY_TR[txt]) swapText(el, DAY_TR[txt]);
    });

    // Filter/Sort toggle buttons
    document.querySelectorAll<HTMLElement>('[data-toggle-controls="filters"]').forEach((btn) => {
      swapText(btn, (btn.textContent || '').replace('Filters', 'Filtreler').replace('active', 'etkin'));
    });
    document.querySelectorAll<HTMLElement>('[data-toggle-controls="sort"]').forEach((btn) => {
      swapText(btn, (btn.textContent || '').replace('Sort', 'Sırala'));
    });
    document.querySelectorAll<HTMLElement>('.weekend-switch').forEach((lbl) => swapOwnText(lbl, (t) => EXACT_TR[t]));
  }

  let issuesTimer: ReturnType<typeof setTimeout> | undefined;
  function updateSidebarBadges() {
    if (typeof data === 'undefined') return;
    const setBadge = (id: string, text: string, warn: boolean) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = text;
      el.hidden = text === '' || text === '0';
      el.classList.toggle('is-warn', Boolean(warn));
    };
    setBadge('badge-courses', String(data.courses?.length || 0), false);
    setBadge('badge-classrooms', String(data.classrooms?.length || 0), false);
    setBadge('badge-staff', String(data.instructors?.length || 0), false);
    if (Array.isArray(data.exams) && data.exams.length && typeof examIsAssigned === 'function') {
      const assigned = data.exams.filter(examIsAssigned).length;
      setBadge('badge-exams', `${assigned}/${data.exams.length}`, false);
    } else {
      setBadge('badge-exams', '', false);
    }
    if (window.__lastIssuesSummary) {
      setBadge('badge-issues', window.__lastIssuesSummary.len ? String(window.__lastIssuesSummary.len) : '', window.__lastIssuesSummary.hard > 0);
    } else if (typeof scheduleIssues === 'function') {
      // Count issues after the page has painted, and only once for a burst of renders:
      // a full check of a large semester takes long enough to make typing lag.
      clearTimeout(issuesTimer);
      issuesTimer = setTimeout(() => {
        if (window.__lastIssuesSummary) return;
        const issues = scheduleIssues();
        const hard = issues.filter((i) => i.severity === 'error').length;
        window.__lastIssuesSummary = { len: issues.length, hard };
        setBadge('badge-issues', issues.length ? String(issues.length) : '', hard > 0);
      }, 400);
    }
  }

  const themeBtn = document.getElementById('theme-toggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
    });
  }

  const langToggle = document.getElementById('lang-toggle');
  if (langToggle) {
    langToggle.addEventListener('click', (ev) => {
      const btn = (ev.target as Element | null)?.closest<HTMLElement>('button[data-lang]');
      if (!btn || btn.dataset.lang === currentLang) return;
      currentLang = btn.dataset.lang!;
      try { localStorage.setItem(LANG_KEY, currentLang); } catch (_) {}
      if (typeof render === 'function') render();
      else translatePageChrome();
    });
  }

  document.addEventListener('click', (ev) => {
    const menu = document.getElementById('header-data-menu') as HTMLDetailsElement | null;
    const target = ev.target as Element | null;
    if (menu && menu.open && !menu.contains(target)) {
      menu.open = false;
    }
    if (menu && target?.closest?.('#header-data-menu button')) {
      menu.open = false;
    }
  });

  // The issue counts are worked out again by the page (or the badges) on each render.
  beforeRender(() => {
    window.__lastIssuesSummary = null;
  });
  afterRender(() => {
    updateSidebarBadges();
    translatePageChrome();
  });

  applyTheme(currentTheme);
  updateSidebarBadges();
  translatePageChrome();
})();

