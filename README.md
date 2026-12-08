# SOCIAL-PUBLISHER

Олон бизнесийн (GoAylal, Хямд цэг, Тэмүүл цэг, Говь аялал цэг …) Facebook, Instagram (дараа нь Threads, YouTube, TikTok, X) аккаунтад Reel, пост автоматаар гаргах **нэг, multi-tenant үйлчилгээ**.

Төлөв (2026-12-08): **1-р үе, шилжүүлэлт хийгдсэн, одоогоор dry-run.** Instagram дараалал, нийтлэгч, Drive эх сурвалж, cron endpoint, шилжилтийн скриптүүд бэлэн. **Нийтлэлт унтраастай** (`PUBLISH_ENABLED=false`), хуучин `travel-backend` нь нийтлэгч хэвээр.

## Шилжилтийн дараалал (давхардалгүй)
1. `.env` бөглөх (`PUBLISH_ENABLED=false` үлдээнэ).
2. `ACCOUNT_TOKEN=… npm run account:add -- --tenant=goaylal --tenant-name=GoAylal --platform=instagram --external-id=<IG id> --display-name="GoAylal IG" --drive-folder-id=<id>` (token зөвхөн env-ээр, шифрлэгдэж хадгалагдана)
3. `npm run migrate:old -- --account=<accountId>` (dry-run), дараа нь **хуучин cron-ыг зогсоогоод** `--apply`
4. Cron-оо `POST /api/cron/publish` руу заана. `PUBLISH_ENABLED=false` үед зөвхөн "хэдэн пост цаг болсныг" хэлнэ.
5. Шалгаад `PUBLISH_ENABLED=true`. Дараагийн нийтлэх цагт **нэг л пост** гарсныг шалгана.

Хуваарь оруулах: `npm run schedule:import -- <schedule.csv> <descriptions.csv> --account=<accountId> [--apply]`.

## Ажиллуулах
```bash
cp .env.example .env     # MONGODB_URI, MASTER_KEY, CRON_SECRET бөглө
npm install
npm test                 # vitest; интеграцийн тестүүд in-memory MongoDB ашиглана (mongod binary нэг удаа татагдана)
npm run build && npm run start:prod   # GET /health
```

## Баримтууд
- [`docs/HANDOFF.md`](docs/HANDOFF.md) — өнөөдрийн байдал, сургамж, дүрэм, нээлттэй асуулт
- [`docs/PLAN.md`](docs/PLAN.md) — бүтэц, нууц, cron, шилжилтийн төлөвлөгөө (давхардалгүй)

## Түр хугацааны хязгаарлалт
Одоо ажиллаж буй Instagram (12/26 21:30 хүртэл), Facebook (12/27 12:00 хүртэл) товлолт хэвээр ажиллана. Шилжилт хийх хүртэл **нэг л нийтлэгч** идэвхтэй байна. Зорилт: 12/20-иос өмнө.

## Нууц
Token, түлхүүр Git-д орохгүй. `.env`-ийг commit хийхгүй.
