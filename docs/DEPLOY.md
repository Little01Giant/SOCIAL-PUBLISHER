# Deploy (Render, үнэгүй багц) ба cutover

Шинэ систем бэлэн болтол хуучин систем (travel-backend cron, Meta дээрх Facebook товлолт) **хөндөгдөхгүй**.

## A. Deploy (хуучинд нөлөөлөхгүй, `PUBLISH_ENABLED=false`)
1. GitHub руу push хийнэ (repo: Little01Giant/SOCIAL-PUBLISHER). `.env` Git-д ороогүй.
2. Render → New → **Blueprint** → энэ repo. `render.yaml`-ийг уншина.
3. Асуусан нууц утгуудыг `.env`-ээсээ хуулж бөглөнө: `MONGODB_URI`, `MASTER_KEY`, `CRON_SECRET`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`. `PUBLIC_BASE_URL` нь үүссэн `https://social-publisher-xxxx.onrender.com`.
   `MASTER_KEY` нь `.env`-тэй **яг ижил** байх ёстой, үгүй бол хадгалсан токенууд уншигдахгүй.
4. Deploy дууссаны дараа `https://<url>/health` нь `{"ok":true}` өгнө.
5. Cron-job.org (үнэгүй): 5 минут тутам `POST https://<url>/api/cron/publish`, толгой `Authorization: Bearer <CRON_SECRET>`. `PUBLISH_ENABLED=false` үед хариу нь `{"dryRun":true,"due":N}` ба юу ч нийтлэхгүй.
   Үнэгүй сервер 15 минут идэвхгүй бол унтдаг. 5 минутын ping түүнийг сэрүүн байлгана. Эхний дуудлага сэрээх хугацаа авч алдаа үзүүлж болно, дараагийнх ажиллана.
6. Mongo Atlas Network Access: `0.0.0.0/0` (Render-ийн IP тогтмол биш).

## B. Cutover (энэ үед л хуучинд хүрнэ)
1. Dry-run хариу `due`-г шалгана: цаг нь өнгөрсөн, хуучин системд аль хэдийн гарсан пост байвал шинэ системээс хасна.
2. Хуучин Instagram cron-ыг зогсооно (travel-backend).
3. Meta дээрх Facebook товлолтыг цуцална (~89 пост, буцаахгүй). Бүртгэлийг хадгална.
4. Render дээр `PUBLISH_ENABLED=true`.
5. Дараагийн нийтлэх цагт Instagram, Facebook дээр **нэг л пост** гарсныг шалгана.
