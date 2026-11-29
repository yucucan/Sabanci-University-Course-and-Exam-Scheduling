# Final sınavı modeli v1 (Fall 2026-27)

Açıklama: "Final Sınavı Modeli v1" belgesi. Gerekli: Python 3 + scipy 1.9+ (Anaconda'da hazır).

Resmi kurallar (hoca, 26 Kasım 2026): günde 4 sınav periyodu (09:00-11:30, 11:50-14:20, 14:40-17:10, 17:30-20:00) ve öğrenci başına günde en fazla 2 sınav.
Amaçların önem sırası kullanıcıya ait: exam_weights.csv dosyasındaki ağırlıkları değiştir ya da --weight isim=değer kullan.

## Klasör
- build_exam_instance.py  data/ (ders programı verisi) -> exam_data/*.csv
- exam_model.py           iki aşamalı model (gün/periyot, sonra sınıf) + gerçek 2025-26 ile karşılaştırma
- validate_exam.py        programı modelden bağımsız kontrol eder
- exam_weights.csv        amaç ağırlıkları (kullanıcı değiştirir)
- data/                   ders programı modelinin tabloları (sınav verisi bunlardan türetilir)
- exam_data/              sınav modelinin girdileri; README.csv her sütunun durumunu yazar
- raw/final_exams_202501.tsv  geçen yılın gerçek final programı (arşivlenmiş BannerWeb sayfası)
- results/                exam_schedule.csv, exam_comparison.csv, exam_schedule_greedy.csv
- Exam_Data_Fall2026.xlsx tüm tablolar tek dosyada (ilk sayfa README)
- run_exam_in_jupyter.ipynb  Anaconda'da adım adım

## Çalıştırma
    python build_exam_instance.py
    python exam_model.py                     # ~2 dk
    python exam_model.py --weight next_day=3 --weight grading=0   # başka ağırlıklarla
    python exam_model.py --seat-factor 0.5   # sınıfın yarısı kullanılırsa
    python validate_exam.py
