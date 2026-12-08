# SOCIAL-PUBLISHER

Олон бизнесийн (GoAylal, Хямд цэг, Тэмүүл цэг, Говь аялал цэг …) Facebook, Instagram (дараа нь Threads, YouTube, TikTok, X) аккаунтад Reel, пост автоматаар гаргах **нэг, multi-tenant үйлчилгээ**.

Төлөв (2026-12-08): **1-р үе эхэлсэн.** NestJS скелетон, `Tenant`/`Account`/`Post` загвар, токены AES-256-GCM шифрлэлт бэлэн. Дараалал, Instagram нийтлэгч, cron хараахан шилжээгүй.

## Ажиллуулах
```bash
cp .env.example .env     # MONGODB_URI, MASTER_KEY, CRON_SECRET бөглө
npm install
npm test                 # vitest
npm run build && npm run start:prod   # GET /health
```

## Баримтууд
- [`docs/HANDOFF.md`](docs/HANDOFF.md) — өнөөдрийн байдал, сургамж, дүрэм, нээлттэй асуулт
- [`docs/PLAN.md`](docs/PLAN.md) — бүтэц, нууц, cron, шилжилтийн төлөвлөгөө (давхардалгүй)

## Түр хугацааны хязгаарлалт
Одоо ажиллаж буй Instagram (12/26 21:30 хүртэл), Facebook (12/27 12:00 хүртэл) товлолт хэвээр ажиллана. Шилжилт хийх хүртэл **нэг л нийтлэгч** идэвхтэй байна. Зорилт: 12/20-иос өмнө.

## Нууц
Token, түлхүүр Git-д орохгүй. `.env`-ийг commit хийхгүй.
