# YouTube: баталгаажуулалт ба API audit-ийн материал

Хоёр тусдаа процесс байна. Хоёуланг нь илгээнэ.

| # | Юу | Хаана | Үр дүн |
|---|----|-------|--------|
| 1 | OAuth app verification | Google Cloud → Google Auth platform → Verification Center | "unverified app" анхааруулга алга болно, sensitive scope-ийн хязгаар арилна |
| 2 | YouTube API Services audit + quota extension | https://support.google.com/youtube/contact/yt_api_form | API-аар оруулсан бичлэг `private`-аар түгжигдэхээ болно, квот нэмэгдэнэ |

Эхлээд 1-ийг, дараа нь 2-ыг илгээ (2-ыг ихэвчлэн 1 дууссаны дараа хүлээж авна).

---

## 0. Урьдчилсан нөхцөл

### 0.1 goaylal.mn-ийг Search Console дээр баталгаажуулах
1. https://search.google.com/search-console → **Add property** → **Domain** → `goaylal.mn`.
2. Өгсөн `google-site-verification=...` TXT мөрийг домэйны DNS дээр (домэйн бүртгүүлсэн газар) нэмнэ.
3. **Verify** дарна (DNS тархахад хэдэн минутаас хэдэн цаг).
4. Баталгаажуулалтыг **little01giant@gmail.com** (Google Cloud project-ийн эзэн) хаягаар хийнэ.

### 0.2 Privacy Policy-д YouTube-ийн хэсэг нэмэх (заавал)
`https://www.goaylal.mn/privacy` хуудасны төгсгөлд дараах хэсгийг нэмнэ. Одоогийн хуудсанд "YouTube" гэсэн үг байхгүй.

**Монгол хувилбар:**

> ### YouTube API үйлчилгээ
> GoAylal нь өөрийн YouTube сувагт (Go Aylal) богино бичлэг оруулахдаа YouTube API Services-ийг ашигладаг. Ингэхдээ бид зөвхөн GoAylal-ийн өөрийн сувгийн эрхээр, өөрсдийн бэлтгэсэн бичлэгийг сувагт нь байршуулж, байршуулсан бичлэгийн төлвийг (нийтлэгдсэн эсэх) уншина.
>
> - Бид гуравдагч этгээдийн YouTube хэрэглэгчийн өгөгдлийг цуглуулахгүй, хадгалахгүй, худалдахгүй, дамжуулахгүй.
> - Хандах эрхийн токеныг шифрлэж хадгална, зөвхөн дээрх үйлдлийн зорилгоор ашиглана.
> - YouTube API Services-ийг ашигласнаар та [YouTube-ийн Үйлчилгээний нөхцөл](https://www.youtube.com/t/terms)-ийг хүлээн зөвшөөрнө.
> - Google-ийн мэдээлэл ашиглалтын талаар [Google-ийн Нууцлалын бодлого](https://policies.google.com/privacy)-ыг үзнэ үү.
> - Та [Google-ийн аюулгүй байдлын тохиргоо](https://security.google.com/settings/security/permissions) хуудаснаас GoAylal-д өгсөн хандах эрхийг хүссэн үедээ цуцалж болно.

**English version (add under the Mongolian text or on an English page):**

> ### YouTube API Services
> GoAylal uses YouTube API Services to upload short videos that we produce to our own YouTube channel ("Go Aylal") and to read the publishing status of those uploads. We act only on our own channel with our own authorization.
>
> - We do not collect, store, sell, or share YouTube user data of third parties.
> - Access tokens are stored encrypted and are used only for the purposes above.
> - By using YouTube API Services you agree to be bound by the [YouTube Terms of Service](https://www.youtube.com/t/terms).
> - Google's handling of data is described in the [Google Privacy Policy](https://policies.google.com/privacy).
> - You can revoke GoAylal's access at any time via the [Google security settings page](https://security.google.com/settings/security/permissions).

### 0.3 Terms хуудас
`https://www.goaylal.mn/terms` дээр дээрх YouTube ToS-ийн холбоос байвал сайн. Заавал биш.

---

## 1. OAuth app verification (Verification Center)

Google Cloud → Google Auth platform → **Verification Center** → "Prepare for verification" дээрх мэдээллийг бүрдүүл.

### 1.1 Branding (аль хэдийн бөглөсөн, шалгах)
- App name: `GoAylal Publisher`
- Support / developer email: `little01giant@gmail.com`
- Home page: `https://www.goaylal.mn/`
- Privacy policy: `https://www.goaylal.mn/privacy`
- Terms of service: `https://www.goaylal.mn/terms`
- Authorized domain: `goaylal.mn` (0.1-ээр баталгаажсан байх ёстой)
- App logo: 120x120 PNG (GoAylal-ийн лого)

### 1.2 Scope тус бүрийн зорилгын тайлбар (англиар оруулна)

**`https://www.googleapis.com/auth/youtube.upload`**

> GoAylal Publisher is an internal tool that publishes the short travel videos produced by GoAylal (goaylal.mn, a Mongolian travel company) to GoAylal's own YouTube channel "Go Aylal". The app uses youtube.upload to upload each prepared video file (videos.insert) with its title and description and, when the schedule requires it, a scheduled publish time. The app is used only by the channel owner, only on the channel owner's own account, and only to upload content the channel owner created. It does not access or upload anything on behalf of third-party users.

**`https://www.googleapis.com/auth/youtube.readonly`**

> After an upload, the app reads the status of that same video (videos.list, part=status) to confirm that it was processed and whether it is public, so the publishing queue can mark it as published or retry on failure. This is needed because uploaded videos may be processed and scheduled asynchronously. The app reads only videos it uploaded itself, on the channel owner's own account. No data is shared with or sold to third parties.

### 1.3 Demo бичлэг (YouTube-д unlisted-ээр тавьж, холбоосыг формд оруулна)
Англи хэлтэй текст/субтитртэй, 3–5 минут. Бичих дараалал:

1. **Google Cloud дэлгэц**: Project нэр, OAuth client ID харуулах (secret харуулахгүй).
2. **Нэвтрэх урсгал**: терминалд `npm run youtube:auth` ажиллуулах → хөтөч дээр consent дэлгэц. **Хөтчийн хаягийн мөр дэх client_id харагдах ёстой**. Consent дэлгэц дээрх app нэр, хоёр эрхийг (Manage your YouTube videos, View your YouTube account) харуулах. Allow дарах.
3. **Ашиглалт**: тухайн Go Aylal сувагт бичлэг оруулдаг (queue-ээр upload) үйлдлийг үзүүл. Жишээ нь админ командаар нэг бичлэг upload хийж, YouTube Studio дээр ороод ирснийг харуулах.
4. **Төлөв унших**: бичлэгийн төлөв (private → public) болсныг системд харуулах.
5. **Хандалтыг цуцлах**: Google Account → Security → Third-party access хуудсанд GoAylal Publisher харагдаж, remove хийж болдгийг харуулах.
6. **Privacy Policy**: goaylal.mn/privacy хуудасны YouTube API хэсгийг харуулах.

Анхаарах: бичлэгт нууц токен, client secret бүү харуул.

### 1.4 Илгээх
Verification Center → **Submit for verification**. Google имэйлээр асуулт асууж болно (ихэвчлэн 2–6 долоо хоног, заримдаа хурдан). Хариуг `little01giant@gmail.com` хаягаар хараарай.

---

## 2. YouTube API Services audit + quota extension

Форм: https://support.google.com/youtube/contact/yt_api_form (YouTube API Services - Audit and Quota Extension Form).

### 2.1 Одоогийн байдал
- Project: `GoAylal` (Google Cloud), API: YouTube Data API v3
- Анхны квот: өдөрт 10,000 нэгж. `videos.insert` нэг удаад 1,600 нэгж, өөрөөр хэлбэл өдөрт ~6 бичлэг.
- Манай хэрэгцээ: GoAylal өдөрт 4 бичлэг (6,400 нэгж). Дараа нь temuul.mn, hymd.mn нэмэгдвэл тус бүр өдөрт ~4, нийт ~12 бичлэг (19,200 нэгж).
- Хүссэн квот: **30,000 нэгж/өдөр**.

### 2.2 Формын хариултууд (англиар)

**Describe your API client / what does it do:**
> An internal publishing tool operated by one small company (GoAylal, a Mongolian travel business). It uploads the short vertical videos the company produces to the company's own YouTube channel(s) on a fixed daily schedule and reads back the status of each upload. It has no public user interface and no third-party users. The channel owner authorizes it once with OAuth; the app then acts only on that owner's own channel.

**Which API methods do you use:**
> `videos.insert` (resumable upload; title, description, privacy status, and publishAt for scheduled publishing), `videos.list` with part=status (confirm that the uploaded video is processed/public), and `channels.list` with mine=true (confirm the authorized channel).

**How many users / what data do you store:**
> One authorized account per channel (the channel owner). We store only the OAuth refresh token, encrypted at rest (AES-256-GCM), and the id of videos we uploaded. We do not collect or store any data about YouTube viewers or other users.

**Why do you need the quota increase:**
> The default 10,000 units/day allows about 6 uploads per day (1,600 units each). We publish 4 videos per day per channel today and plan 2 further channels of the same company, i.e. about 12 uploads per day (19,200 units) plus status reads. We request 30,000 units/day to leave headroom for retries after transient failures.

**Compliance:**
> Privacy policy: https://www.goaylal.mn/privacy (includes the YouTube API Services section and links to the YouTube Terms of Service and the Google Privacy Policy). Terms: https://www.goaylal.mn/terms. The app does not scrape, does not show ads, does not alter or download others' content, and does not display YouTube data to third parties.

### 2.3 Дараагийн алхам
Audit батлагдсаны дараа YouTube Studio дээр API-аар оруулсан бичлэг public болох боломжтой болно. Түүнээс өмнө бичлэг `private` түгжигдэнэ. Түр хугацаанд бичлэгийг гараар public болгох эсвэл үнэхээр шаардлагатай бол Studio-оос оруулах.

---

## 3. Хугацааны төлөвлөгөө

1. Privacy Policy-д YouTube хэсэг нэмэх (1 өдөр)
2. Search Console дээр домэйн баталгаажуулах (1 өдөр)
3. Demo бичлэг хийх (1 өдөр)
4. Verification Center-т илгээх
5. Баталгаажсаны дараа API audit/quota форм илгээх

Эдгээрийн алийг нь ч хүлээж 12/9-ийн Instagram, Facebook, Threads-ийн эхлэлд саад болохгүй. YouTube-ийг audit дуусах хүртэл автомат нийтлэлд холбохгүй байх нь зүйтэй.

---

## 4. Demo бичлэгийн дэлгэц, ярианы бичвэр (3–4 минут)

Бэлтгэл:
- Дэлгэцийн бичлэгийн програм (OBS эсвэл Win+G).
- Терминал нээ, `cd D:\Projects\SOCIAL-PUBLISHER`.
- Эхлэхээс өмнө https://myaccount.google.com/permissions дээр "GoAylal Publisher"-ийн хандалтыг устга (consent дэлгэц дахин гарахын тулд).
- Богино бичлэг бэлд (жишээ нь `D:\Files\GoAylal\Reels\city_pairs\chat\zagvar6_chat_danang_vs_shanghai.mp4`).
- Бичлэг хийх үед Google Cloud дэлгэцэд client secret, терминалд токен харагдахгүй байхыг шалга.

| # | Дэлгэц | Яриа (англиар) |
|---|--------|----------------|
| 1 | Google Cloud → Google Auth platform → Branding (app name, домэйн, privacy/terms холбоос) | "This is GoAylal Publisher, an internal tool of GoAylal, a Mongolian travel company. It publishes our own short travel videos to our own YouTube channel." |
| 2 | Data Access хуудас (хоёр scope) | "We request two scopes: youtube.upload, to upload our videos, and youtube.readonly, to read back the status of the videos we uploaded." |
| 3 | Терминал: `npm.cmd run youtube:auth -- "<client.json>" --demo` → холбоосыг хөтөч дээр нээх → consent дэлгэц (app нэр, хоёр эрх, хаягийн мөрөнд client_id) → Allow | "The channel owner signs in once and grants access. The consent screen shows the app name and the two permissions." |
| 4 | Терминалд `Channel: Go Aylal (id ...)` ба "Authorization succeeded" | "The app confirms which channel it is connected to. The token is stored encrypted and is never shown." |
| 5 | Терминал: `npm.cmd run youtube:demo -- "<video.mp4>"` | "Now the app uploads a video to this channel using videos.insert. The video is private." |
| 6 | Терминалын гаралт (Video id, Studio холбоос) → YouTube Studio дээр тэр бичлэгийг нээх (private) | "The video appears in YouTube Studio on our channel as private. The app then reads its status with videos.list." |
| 7 | https://www.goaylal.mn/privacy → 7-р хэсэг "YouTube API үйлчилгээ" | "Our privacy policy describes the use of YouTube API Services and links to the YouTube Terms of Service and the Google Privacy Policy." |
| 8 | https://myaccount.google.com/permissions → GoAylal Publisher → Delete all connections | "The owner can revoke access at any time from the Google account settings. We only act on our own channel and do not collect other users' data." |

Дууссаны дараа:
1. YouTube Studio дээр demo бичлэгийг (`GoAylal Publisher demo (private)`) устга.
2. Дэлгэцийн бичлэгийг YouTube-д **Unlisted**-ээр байршуул, холбоосыг Verification Center-ийн формд оруул.
3. 8-р алхмаас хойш системд YouTube хандалт алга болно. Дараа нь `youtube:auth -- <client.json> --tenant=goaylal` ажиллуулж шинэ токен ав (аль хэдийн нэмэгдсэн хаяг байвал алдаа гарна: өмнөхийг эхлээд устгах эсвэл токеныг шинэчлэх шаардлагатай; надад хэлээрэй).
