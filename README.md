# SOCIAL-PUBLISHER

Олон бизнесийн (GoAylal, Хямд цэг, Тэмүүл цэг, Говь аялал цэг …) Facebook, Instagram (дараа нь Threads, YouTube, TikTok, X) аккаунтад Reel, пост автоматаар гаргах **нэг, multi-tenant үйлчилгээ**.

Төлөв (2026-12-08): **1-р үе, шилжүүлэлт хийгдсэн, одоогоор dry-run.** Instagram дараалал, нийтлэгч, Drive эх сурвалж, cron endpoint, шилжилтийн скриптүүд бэлэн. **Нийтлэлт унтраастай** (`PUBLISH_ENABLED=false`), хуучин `travel-backend` нь нийтлэгч хэвээр.

## Шилжилтийн дараалал (давхардалгүй)
1. `.env` бөглөх (`PUBLISH_ENABLED=false` үлдээнэ).
2. `ACCOUNT_TOKEN=… npm run account:add -- --tenant=goaylal --tenant-name=GoAylal --platform=instagram --external-id=<IG id> --display-name="GoAylal IG" --drive-folder-id=<id>` (token зөвхөн env-ээр, шифрлэгдэж хадгалагдана)
3. `npm run migrate:old -- --account=<accountId>` (dry-run), дараа нь **хуучин cron-ыг зогсоогоод** `--apply`
4. Cron-оо `POST /api/cron/publish` руу заана. `PUBLISH_ENABLED=false` үед зөвхөн "хэдэн пост цаг болсныг" хэлнэ.
5. Шалгаад `PUBLISH_ENABLED=true`. Дараагийн нийтлэх цагт **нэг л пост** гарсныг шалгана.

**Facebook Page** (Instagram-тай адил): `ACCOUNT_TOKEN=<Page token> npm run account:add -- --tenant=goaylal --platform=facebook --external-id=<Page id> --display-name="GoAylal FB"`. Meta-д зөвхөн гарын үсэгтэй R2 холбоос өгнө, Facebook өөрөө татна. Meta дээр API-аар аль хэдийн товлогдсон постууд (12/27 хүртэл) давхцахгүйн тулд FB аккаунтын импортод `--from=2026-12-28` өгнө.

## Хэрхэн нийтлэгдэх вэ (платформ бүр өөр)
| Платформ | Яаж | Хэзээ манай систем авна |
|---|---|---|
| Instagram | Манай cron нийтлэх цаг болоход **шууд** нийтэлнэ | Цаг болоход |
| Facebook | **Facebook-ийн өөрийн товлолт** (`scheduled_publish_time`). Серверийг унтраасан ч цагтаа гарна | Нийтлэх цагаас **28 хоногийн өмнөөс** (`FACEBOOK_SCHEDULE_DAYS`-аар өөрчилнө). Үүнээс ойрхон (<15 мин) бол шууд нийтэлнэ |

Facebook дээр товлогдсон пост `scheduled` төлөвтэй болно. Цаг нь өнгөрсний 10 минутын дараа cron Facebook-оос "нийтлэгдсэн үү" гэж асууж `published` болгоно. Тэр хүртэл R2-ын файл устахгүй.
Сарын төлөвлөгөөг оруулахад: `schedule:import` → `r2:upload` (одоогийн болон дараа сарыг хоёуланг) → cron. Facebook-ийн дараагийн 28 хоногийн пост өөрөө Meta дээр товлогдоно, Instagram-ынх цагтаа гарна.

Хуваарь оруулах: `npm run schedule:import -- <schedule.csv> <descriptions.csv> --account=<accountId> [--apply]`.

## Бичлэгийн хадгалалт: Cloudflare R2, сар сараар
Түлхүүр нь `<tenantSlug>/<YYYY-MM>/<driveFileId>.mp4`. Нэг bucket, tenant тус бүр өөрийн prefix-тэй. Хадгалалт 10 GB-аас доош байвал үнэ $0.

1. `.env`-д `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`-ыг бөглөнө. `R2_PUBLIC_BASE_URL` хоосон бол bucket хаалттай, нийтлэх үед 6 цагийн гарын үсэгтэй холбоос ашиглана.
2. **Өөрийн компьютероос** (Railway-ийн үнэгүй багц сард 5 GB-тай тул тэнд биш) дараа сарын бичлэгийг байршуулна:
   ```bash
   npm run r2:upload -- --month=2027-01           # dry-run, юу upload хийхийг харуулна
   npm run r2:upload -- --month=2027-01 --apply   # Drive -> R2, хэмжээг шалгаад постуудыг R2 руу шилжүүлнэ
   ```
   `--month` өгөхгүй бол Улаанбаатарын цагаар дараа сар. `--tenant=<slug>` нэг бизнесээр хязгаарлана. `--no-public-check` нийтийн хаягийн HEAD шалгалтыг алгасна.
3. Шинэ сар эхэлсний дараа өмнөх сарын **бүрэн нийтлэгдсэн** бичлэгийг устгана:
   ```bash
   npm run r2:cleanup                             # dry-run
   npm run r2:cleanup -- --apply                  # устгана (--before=YYYY-MM-DD)
   ```
   Эсвэл cron: `POST /api/cron/cleanup` (`CLEANUP_ENABLED=true` үед л устгана, үгүй бол тайлагнана). Нийтлэгдээгүй пост нэг л байвал тэр файл үлдэнэ. Одоогийн сарын эхнээс хойшхи огноо өгвөл татгалзана. Түлхүүрийн хэлбэрт таарахгүй объектод (жишээ нь `attractions/`) хэзээ ч хүрэхгүй.

### Drive-гүйгээр, локал фолдероос
```bash
npm run schedule:import -- <schedule.csv> <descriptions.csv> --account=<id> --local-root=D:\Files\GoAylal --apply   # пост `local` төлөвтэй үүснэ, нийтлэгдэхгүй
npm run r2:upload -- --month=2027-01 --local-root=D:\Files\GoAylal --apply                                      # R2 руу оруулаад пост R2 болно
npm run r2:status -- --local-root=D:\Files\GoAylal                                                              # сар бүр: оруулсан / оруулаагүй / R2-оос алга / товлогдоогүй
```
`local` төлөвтэй пост R2 руу орох хүртэл **хэзээ ч нийтлэгдэхгүй**. Файлын нэр давхардсан эсвэл олдохгүй бол алгасч, шалтгааныг хэлнэ.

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
