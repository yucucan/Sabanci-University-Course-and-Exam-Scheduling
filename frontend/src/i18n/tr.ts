// Turkish text by key (src/i18n/en.ts lists every key with its English). A key missing here is
// shown in English.
import type { MessageKey } from './en.ts';

export const tr: Partial<Record<MessageKey, string>> = {
  // app
  'app.classrooms': 'Derslikler',
  'app.courses': 'Dersler',

  // availability
  'availability.available': 'Uygun',
  'availability.preferred': 'Tercih edilen',
  'availability.unavailable': 'Uygun değil',

  // checks
  'checks.allFindings': 'Tüm bulgular',
  'checks.noFindingsOfThisKind': 'Bu türde bulgu yok.',
  'checks.showFindings': 'Gösterilecek bulgular',

  // common
  'common.advisories': 'Uyarılar',
  'common.allocateExamWindowsSplitLarge': 'Sınav pencerelerini atayın, büyük salonları bölün ve gözetmen dağılımını dengeleyin.',
  'common.capacityOverlaps': 'Kapasite ve çakışmalar',
  'common.classroomTimetable': 'Derslik Programı',
  'common.clearFilters': 'Filtreleri temizle',
  'common.closedToTeaching': 'Derse kapalı',
  'common.cohortRuleClashes': 'Öğrenci grubu ve kural çakışmaları',
  'common.compareCapacity': 'Kapasite karşılaştır →',
  'common.configureCoordinatorTeamTaughtStaff': 'Koordinatör / Ortak Ders öğretim modlarını ve Çok Şubeli Seçim bloklarını yönetin.',
  'common.courseTimetable': 'Ders Programı',
  'common.defterdarGuide': 'Defterdar kılavuzu',
  'common.delete': 'Sil',
  'common.details': 'Detaylar',
  'common.edit': 'Düzenle',
  'common.examChecks': 'Sınav kontrolleri',
  'common.examScheduling': 'Sınav planlaması',
  'common.general': 'Genel Ayarlar',
  'common.generatePlacementsRunMinimalDisruption': 'Yerleşim oluşturun, en az bozulmayla onarım yapın veya sığdırma yollarını karşılaştırın.',
  'common.hardConflicts': 'Kesin çakışmalar',
  'common.historicalArchive': 'Geçmiş Dönem Arşivi',
  'common.improvementsAndBugs': 'İyileştirmeler ve hatalar',
  'common.instructorTimetable': 'Öğretim Elemanı Programı',
  'common.loadAnyOfThe83': '83 Sabancı BannerWeb döneminden (1999–2026) istediğinizi PostgreSQL veritabanına yükleyin.',
  'common.manageMidtermsFinalsAndThe': 'Ara sınavları, finalleri ve planlanabilecekleri zaman aralıklarını yönetin.',
  'common.noScheduleIssuesFoundBy': 'Bu kontroller program sorunu bulmadı.',
  'common.preferred': 'Tercih edilen',
  'common.printTimetable': 'Programı yazdır',
  'common.printView': 'Görünümü yazdır',
  'common.reviewSchedule': 'Programı incele →',
  'common.roleBlockStudio': 'Rol & Blok Stüdyosu',
  'common.roomOccupancy': 'Derslik doluluğu',
  'common.scheduleChecks': 'Program kontrolü',
  'common.scheduleChecksFeasibilityVerification': 'Program kontrolleri ve fizibilite doğrulaması',
  'common.scheduleRepair': 'Planlama & Onarım',
  'common.scheduleReview': 'Program inceleme ve onarım',
  'common.schedulingRules': 'Planlama kuralları',
  'common.showWeekends': 'Hafta sonlarını göster',
  'common.teachingStaff': 'Öğretim elemanları',
  'common.time': 'Saat',
  'common.travelTurnaround': 'Ulaşım ve geçiş süreleri',
  'common.unavailable2': 'Uygun değil',
  'common.wastedSeatsUnplaced': 'Boş koltuklar ve yerleşmeyenler',

  // courses
  'courses.open': 'Aç',

  // day
  'day.fri': 'Cum',
  'day.friday': 'Cuma',
  'day.mon': 'Pzt',
  'day.monday': 'Pazartesi',
  'day.sat': 'Cmt',
  'day.saturday': 'Cumartesi',
  'day.sun': 'Paz',
  'day.sunday': 'Pazar',
  'day.thu': 'Per',
  'day.thursday': 'Perşembe',
  'day.tue': 'Sal',
  'day.tuesday': 'Salı',
  'day.wed': 'Çar',
  'day.wednesday': 'Çarşamba',

  // exams
  'exams.all': 'Tümü',
  'exams.allocateRoomsAndTimes2': 'Sınav yeri ve saati ata',
  'exams.allowedExamWindows': 'İzin verilen sınav aralıkları',
  'exams.awaitingAllocation': 'yer bekliyor',
  'exams.exams2': 'Sınavlar',

  // footer
  'footer.sub': 'Ders, derslik ve sınav planlama',

  // header
  'header.data': 'Veri ▾',
  'header.exportJson': 'JSON Dışa Aktar',
  'header.importJson': 'JSON İçe Aktar',
  'header.reset': 'Varsayılan veriyi geri yükle',
  'header.spreadsheets': 'E-Tablolar',
  'header.subtitle': 'Ders, derslik ve sınav planlama',
  'header.themeDark': '☾ Koyu',
  'header.themeLight': '☀ Açık',
  'header.undo': 'Geri Al',

  // nav
  'nav.classrooms': 'Derslikler',
  'nav.courses': 'Dersler',
  'nav.examAlloc': 'Sınav yeri ve saati ata',
  'nav.exams': 'Sınavlar & Gözetmenler',
  'nav.feedback': 'İyileştirmeler ve hatalar',
  'nav.general': 'Genel Ayarlar',
  'nav.group.catalog': 'Katalog & Kurallar',
  'nav.group.exams': 'Sınavlar',
  'nav.group.overview': 'Genel Bakış & Veritabanı',
  'nav.group.support': 'Destek',
  'nav.group.timetable': 'Ders Programı & Derslikler',
  'nav.help': 'Kılavuz',
  'nav.instructors': 'Öğretim elemanları',
  'nav.issues': 'Program kontrolleri',
  'nav.occupancy': 'Derslik doluluğu',
  'nav.overview': 'Genel Bakış',
  'nav.planning': 'Planlama & Onarım',
  'nav.rules': 'Rol & Blok Kuralları',
  'nav.semesters': 'Paylaşılan dönemler',
  'nav.timetable': 'Haftalık ders programı',

  // occupancy
  'occupancy.free': 'Boş',
  'occupancy.occupied': 'Dolu',
  'occupancy.weeklyOccupancy': 'Haftalık doluluk',

  // overview
  'overview.activeCourses': 'Aktif dersler',
  'overview.allChecks': 'Tüm kontroller →',
  'overview.bookedSeatFill': 'Doluluk oranı',
  'overview.classroomsLabs': 'Derslik & lab',
  'overview.courseClassroomExamScheduling': 'Ders, Derslik ve Sınav Planlama',
  'overview.examsProctors': 'Sınavlar & Gözetmenler',
  'overview.highsPostgresql': 'HiGHS + PostgreSQL →',
  'overview.liveAcademicTimetableClassroomInventory': 'Sabancı Üniversitesi için güncel akademik ders programı, derslik envanteri ve sınav hazırlığı.',
  'overview.openWeeklyTimetable': 'Haftalık Programı Aç →',
  'overview.overview': 'Genel Bakış',
  'overview.peak': 'zirve',
  'overview.quickWorkspaceActions': 'Hızlı çalışma alanı işlemleri',
  'overview.scheduleFeasibilityChecks': 'Program ve fizibilite kontrolleri',
  'overview.scheduleRepairHighs': 'Planlama & Onarım (HiGHS)',
  'overview.schedulingAndCapacityOverview': 'Planlama ve kapasite özeti',
  'overview.weeklyRoomLoad40Grid': 'HAFTALIK DERSLİK YOĞUNLUĞU (:40)',
  'overview.weeklyTimetable40': 'Haftalık Program (:40)',

  // records
  'records.cancel': 'İptal',
  'records.saveChanges': 'Değişiklikleri kaydet',

  // semesters
  'semesters.sharedSemesters': 'Paylaşılan dönemler',

  // shared
  'shared.bannerwebTerms': '83 BannerWeb dönemi →',
  'shared.localBrowserWorkspace': 'Yerel tarayıcı çalışma alanı',
  'shared.postgresqlLive': 'PostgreSQL Canlı',
  'shared.postgresqlReady': 'PostgreSQL Hazır',

  // sidebar
  'sidebar.guideLink': 'İlk kez mi buradasınız? Kılavuzu açın →',

  // skip
  'skip': 'İçeriğe geç',

  // staff
  'staff.findTeachingStaff': 'Öğretim elemanı bul',
  'staff.schedule': 'Program',
  'staff.teaching2': 'Derste',
  'staff.weeklyStaffAvailability': 'Haftalık personel uygunluğu',

  // timetable
  'timetable.allCampus': 'Tüm Kampüs',
  'timetable.close': 'Kapat ×',
  'timetable.editPlacement': 'Yerleşimi Düzenle',
  'timetable.focusOnAClassroomInstructor': 'Haftalık programını doğrudan incelemek ve düzenlemek için bir derslik, öğretim elemanı veya ders seçin.',
  'timetable.fullRoomView': 'Tam derslik görünümü',
  'timetable.fullStaffView': 'Tam öğretim elemanı görünümü',
  'timetable.openFullCourseRecord': 'Tam ders kaydını aç',
  'timetable.savePlacement': 'Yerleşimi kaydet',
  'timetable.unplaceTime': 'Saati kaldır',
  'timetable.weeklyTimetable': 'Haftalık ders programı',
};
