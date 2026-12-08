# Deploy (Railway Hobby, $5/сар) ба cutover

Шинэ систем бэлэн болтол хуучин систем (travel-backend cron, Meta дээрх Facebook товлолт) **хөндөгдөхгүй**.

## A. Deploy (хуучинд нөлөөлөхгүй, `PUBLISH_ENABLED=false`)
1. GitHub-д push хийгдсэн (Little01Giant/SOCIAL-PUBLISHER).
2. railway.com → Hobby план. **New Project → Deploy from GitHub repo** → SOCIAL-PUBLISHER. `railway.json` build/start/healthcheck-ийг өгнө.
3. Сервис → **Variables** дээр `.env`-ээсээ хуулж бөглөнө:
   `MONGODB_URI`, `MASTER_KEY` (`.env`-тэй яг ижил), `CRON_SECRET`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`,
   `PUBLISH_ENABLED=false`, `CLEANUP_ENABLED=false`, `FACEBOOK_SCHEDULE_DAYS=25`, `NODE_ENV=production`.
   `LOCAL_VIDEO_ROOT`, `GOAYLAL_*` хэрэггүй (токен өгөгдлийн санд шифрлэгдсэн байгаа). `PORT`-ыг Railway өөрөө өгнө.
4. Сервис → Settings → Networking → **Generate Domain**. Гарсан `https://<name>.up.railway.app`-ыг `PUBLIC_BASE_URL` болгоно.
5. `https://<домэйн>/health` нь `{"ok":true}` өгнө.
6. Cron-job.org (үнэгүй): 5 минут тутам `POST https://<домэйн>/api/cron/publish`, толгой `Authorization: Bearer <CRON_SECRET>`. `PUBLISH_ENABLED=false` үед хариу `{"dryRun":true,"due":N}`, юу ч нийтлэхгүй.
7. Mongo Atlas Network Access: `0.0.0.0/0`.
8. Railway самбарт сарын ашиглалтыг эхний долоо хоногт харж $5-д багтаж байгааг шалгана.

## B. Cutover (шийдвэр: Meta дээр аль хэдийн товлогдсоныг ЦУЦЛАХГҮЙ, тэндээс үргэлжлүүлнэ)
- **Facebook:** Meta дээр товлогдсон 89 пост (12/5–12/27 12:00) хэвээр. Шинэ системээс давхцсан 73 мөрийг арилгасан (`posted.json`-той тулгасан). Шинэ систем 12/27 18:00-оос хойшхийг Meta-гийн товлолтоор (25 хоногийн цонх) хариуцна.
- **Instagram:** хуучин travel-backend-ийн товлосон постууд дуустал (12/26 21:30) ажилласаар. Шинэ систем 12/27 12:00-оос. 
1. Railway дээр `PUBLISH_ENABLED=true` (хуучин cron-д хүрэхгүй).
2. Дараагийн нийтлэх цагт **нэг л пост** гарсныг шалгана.
3. 12/26 21:30-ын дараа хуучин Instagram cron-ыг зогсооно.
