# goaylal.mn-ийн эхний ажиллуулалт: надад юу хэрэгтэй вэ

Бөглөх файл: [`.env.goaylal`](../.env.goaylal) (Git-д орохгүй). Нууц утгыг чатад бүү бич, файлдаа л бөглө. Би үүнээс `.env` үүсгэж, `account:add` ажиллуулна.

## Одоо байгаа код ба дутуу зүйл
| Платформ | Код | Тайлбар |
|---|---|---|
| Instagram | **Бэлэн** (dry-run тестлэгдсэн) | Эхлээд үүнийг амьд болгоно |
| Facebook Page | Байхгүй | Дараагийн алхам, Graph API Reels |
| Threads | Байхгүй | Дараа нь, Meta-гийн ижил app |
| YouTube Shorts | Байхгүй | Квот, баталгаажуулалт шаардлагатай |
| TikTok | Байхгүй | Аудит өгөхгүй бол зөвхөн private гарна |

Санал болгох дараалал: **IG амьд (тест) → FB → Threads → YouTube → TikTok**. Тиймээс IG, R2, Drive, Mongo, Render-ийн утгыг эхлээд бөглө. Үлдсэнийг дараа нь, ирэх үед нь.

## 1. Үйлчилгээ, хаягууд (та үүсгэнэ)
1. **MongoDB Atlas** (үнэгүй M0 хангалттай): cluster, DB хэрэглэгч, `0.0.0.0/0` сүлжээний эрх -> `MONGODB_URI`.
2. **Cloudflare R2**: bucket үүсгээд "Manage R2 API Tokens"-оос Object Read & Write token авна -> `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`. **Custom domain, r2.dev шаардлагагүй.** Bucket хаалттай (Public Access: Disabled) үлдэнэ. Нийтлэх үед апп 6 цагийн гарын үсэгтэй холбоос үүсгэж Meta-д өгнө. `R2_PUBLIC_BASE_URL`-ыг хоосон үлдээнэ.
3. **Render**: Web Service үүсгэнэ (үнэгүй багц унтдаг, тиймээс cron-оор сэрээнэ). Гарсан URL -> `PUBLIC_BASE_URL`.
4. **Cron дуудагч** (cron-job.org гэх мэт): `POST {PUBLIC_BASE_URL}/api/cron/publish` 5 минут тутам, толгойд `Authorization: Bearer <CRON_SECRET>`.
5. **Google Drive: шаардлагагүй.** Бичлэгийг `D:\Files\GoAylal`-аас шууд R2 руу upload хийнэ (`--local-root`).
6. `MASTER_KEY`, `CRON_SECRET`: өөрөө үүсгэнэ (файлд тушаал бичсэн). **MASTER_KEY-ийг нөөцөлж хадгал**, алдвал хадгалсан token-ууд уншигдахгүй.

## 2. Instagram
Одоогийн хуучин системд ажиллаж буй утгуудыг ашиглана. Хуучин `travel-backend`-ийн `config.env`-ээс хуулж болно.
- `GOAYLAL_IG_USER_ID`: Instagram Business/Creator хэрэглэгчийн ID
- `GOAYLAL_IG_ACCESS_TOKEN`: `instagram_content_publish` эрхтэй урт хугацааны token
- Facebook Page-тэй холбогдсон Business аккаунт байх ёстой.

## 3. Facebook Page
- `GOAYLAL_FB_PAGE_ID`
- `GOAYLAL_FB_PAGE_ACCESS_TOKEN`: Page token (`pages_manage_posts`, `pages_read_engagement`, `publish_video`). Урт хугацааны user token-оос авбал хугацаагүй Page token гарна.

## 4. Meta app (IG, FB, Threads-ийн token шинэчлэл)
- `META_APP_ID`, `META_APP_SECRET`: developers.facebook.com дээрх app. **App Live горимд байх ёстой**, үгүй бол зөвхөн таны өөрийн аккаунтад ажиллана. Token 60 хоногт дуусдаг тул шинэчлэх ажлыг дараа нь нэмнэ.

## 5. Threads
- Meta-ийн нэг app дээр "Threads API" use case нэмнэ. `threads_basic`, `threads_content_publish` эрх.
- `GOAYLAL_THREADS_USER_ID`, `GOAYLAL_THREADS_ACCESS_TOKEN` (урт хугацааны, 60 хоног).

## 6. YouTube Shorts
- Google Cloud project, YouTube Data API v3 идэвхжүүлнэ. OAuth client (Web) -> `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`.
- Нэг удаа зөвшөөрөл өгч `youtube.upload` эрхтэй **refresh token** авна (би скрипт бичиж өгнө) -> `GOAYLAL_YT_REFRESH_TOKEN`; `GOAYLAL_YT_CHANNEL_ID`.
- Анхаар: нэг upload ≈ 1600 квот нэгж, өдрийн үндсэн квот 10,000 -> өдөрт ≈ 6 бичлэг. Гурван сайт × 4 = 12 тул **квот нэмэгдүүлэх хүсэлт** хэрэгтэй. Мөн API аудитгүй төсөл ачаалсан бичлэгийг private болгодог.

## 7. TikTok
- developers.tiktok.com дээр app, **Content Posting API** (Direct Post). -> `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`.
- Аккаунтаар нэвтрүүлж `GOAYLAL_TIKTOK_OPEN_ID`, access ба refresh token авна (би скрипт бичнэ).
- Анхаар: аудит өгөөгүй app-ийн бичлэг зөвхөн private гарна. Аудит хэдэн долоо хоног болдог тул **өнөөдрөөс эхлүүлэх** нь дээр.

## 8. Танаас шийдвэр хэрэгтэй зүйл
1. Reel бүрийн тайлбар (caption) хаанаас гарах вэ: одоогийн `descriptions.csv` хэвээр үү, платформ бүрт өөр үү?
2. Нэг reel 5 платформд зэрэг гарах уу, эсвэл цагийн зөрүүтэй юу?
3. Одоогийн Instagram (12/26 хүртэл), Facebook (12/27 хүртэл) товлолт хуучин системд байгаа. Шилжих өдрөө хэзээ гэж тохиролцох уу?

## 9. Бөглөсний дараа
Файлаа хадгалаад "бэлэн" гэж бич. Би дараах зүйлийг хийнэ: `.env` үүсгэх -> `account:add` -> `migrate:old` dry-run -> `r2:upload` dry-run -> Render deploy -> нэг пост шалгах.

## Threads, YouTube Shorts, TikTok

Add each as an account (credentials are encrypted in the DB):

- **Threads**: `ACCOUNT_TOKEN='{"accessToken":"<long-lived token>"}'`, `--external-id=<threads user id>`. The token is renewed automatically after 30 days.
- **YouTube**: `ACCOUNT_TOKEN='{"clientId":"..","clientSecret":"..","refreshToken":".."}'`, `--external-id=<channel id>`. Uploads are `private` + `publishAt` until the Google project passes the API audit; quota (~6 uploads/day by default) needs an increase for several sites.
- **TikTok**: `ACCOUNT_TOKEN='{"clientKey":"..","clientSecret":"..","refreshToken":".."}'`, `--external-id=<open_id>`. Posts are `SELF_ONLY` until TikTok audits the app; then set `TIKTOK_PRIVACY_LEVEL=PUBLIC_TO_EVERYONE`. The rotated refresh token is saved automatically.

None of these three has been exercised against the real APIs yet; test with one post per platform before importing a full schedule.
