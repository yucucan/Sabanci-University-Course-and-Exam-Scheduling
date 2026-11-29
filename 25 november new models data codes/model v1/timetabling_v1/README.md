# Course Timetabling Model v1

Anaconda → Jupyter Notebook → bu klasördeki `run_in_jupyter.ipynb` dosyasını açın, hücreleri sırayla çalıştırın. Ek paket kurmak gerekmez (scipy ≥ 1.9 yeterli).

Komut satırından:

    python build_instance.py                 # data/*.csv dosyalarını üretir
    python model.py --evaluate-published     # yayınlanan programın değerleri
    python model.py                          # programı sıfırdan kur (varsayılan)
    python model.py --keep-published         # yayınlanan programa sadık kalarak yeniden planla
    python model.py --weight empty_seats=0.2 --weight morning_rec=0   # başka ağırlıklarla
    python model.py --scenario close-room    # en büyük derslik kapalı
    python model.py --scenario close-5       # en büyük 5 derslik kapalı
    python model.py --scenario enrollment    # 5 dersin kaydı iki katı
    python validate.py results/timetable_base.csv

Veri: ders, section, saat yapısı, yayınlanan gün/saat/derslik gerçek (BannerWeb, Fall 2026-27; SUchedule projesinin herkese açık dosyası, MIT lisansı). Kayıt sayıları ve kontenjanlar BannerWeb'in herkese açık section sayfalarından (24 Kasım 2026). Derslik kapasiteleri kontenjanlardan tahmin. Akademik bloklar CS, EE, IE, ME, DSA resmi ders planlarından (raw/course_plans_fall.csv), diğer programlar için sentetik. Hoca müsaitlikleri, istekleri ve sabit saatler sentetik. Hoca isimleri kodlu.

Ağırlıklar (amaçların önem sırası) kullanıcıya ait: `weights.csv` dosyasındaki `weight` sütununu değiştir ya da `--weight isim=değer` kullan. Her çalıştırmanın sonunda `WEIGHTED OBJECTIVE` = ağırlıklı toplam (küçük olan daha iyi). Senaryolar her zaman yayınlanan programa sadık kalır (`--no-stability` ile sıfırdan).

Model açıklaması: "Timetabling v1 Modeli" belgesi

## Final sınavı modeli

    python build_exam_instance.py            # exam_data/*.csv (resmi: günde 4 periyot, öğrenci başına günde en fazla 2 sınav)
    python exam_model.py                     # gün/slot + sınıf ataması, gerçek 2025-26 programıyla karşılaştırma
    python exam_model.py --weight next_day=3 # başka ağırlıklarla (exam_weights.csv)
    python exam_model.py --seat-factor 0.5   # sınavda sınıfların yarısı kullanılırsa
    python validate_exam.py                  # bağımsız kontrol
