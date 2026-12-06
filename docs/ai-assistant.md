# Gợi ý hội nghị bằng AI

Người dùng mô tả đề tài bằng tiếng Việt hoặc tiếng Anh, hệ thống trả về tối đa 5 hội nghị phù hợp kèm lý do.
AI **không tự tìm hội nghị**: AI chỉ dịch câu hỏi thành bộ lọc, việc lọc do SQL làm, và AI chỉ được chọn trong danh sách có thật.
Quyết định thiết kế: QĐ8, QĐ9 trong [t5-feedback-improvement-plan.md](t5-feedback-improvement-plan.md).

## Trạng thái

| Phần | Trạng thái |
|---|---|
| Backend: luồng 5 bước, cache, ngân sách AI, giới hạn tần suất | Xong, có test (82 test backend) |
| Chuẩn hóa quốc gia/khu vực (backend) | Xong: 100% kỳ có địa điểm thật nhận ra quốc gia; Việt Nam 11 kỳ (đã gỡ 2 bản ghi kiểm thử giả `fixture-*` lẫn trong snapshot) |
| Chatbot hỏi tiếp và hỏi về một hội nghị (`/api/chat`), dự phòng khi AI lỗi | Xong, có test (xem mục 8); giao diện hỏi tiếp ở widget và trang Gợi ý AI |
| Widget frontend (mọi trang trừ trang Gợi ý AI) | Xong, đã chạy thử bằng Chrome headless ở 360px và 1366px |
| Trang `match.html` (TV2-04, TV2-05, TV2-06, TV2-09) | Xong: một cột, hai trạng thái hỏi/kết quả, kết quả là bảng xếp hạng có lý do luôn hiện (bản thiết kế lại 29/11); menu "Gợi ý AI" luôn hiện, chưa cấu hình backend thì trang báo tính năng chưa bật; `?q=` điền sẵn và tự gợi ý |
| Gọi Gemini thật | Chạy được với `gemini-3.5-flash-lite` (khoảng 2,5–3 giây mỗi câu); 10 câu thử phân tích đúng, câu lừa và câu lạc đề bị chặn |
| Topics từ trang CFP (TV1-07/08) | Chưa làm; BM25 đang chạy trên tên hội nghị + mô tả lĩnh vực |
| Lọc quốc gia trên trang Explore (TV3-04) | Chưa làm; URL "Xem trong trang Hội nghị" đã có `region`/`country` để dùng khi xong |

## 1. Luồng xử lý `POST /api/match`

| Bước | Ở đâu | Làm gì | Khi lỗi |
|---|---|---|---|
| 0 | `match.js` | Tra cache 24 giờ theo SHA-256 của (phiên bản prompt, mô tả đã chuẩn hóa, bộ lọc) | — |
| 1 | `prompts.js` + `gemini.js` | Gemini đọc câu hỏi, trả JSON bộ lọc theo `PARSE_SCHEMA`, chờ tối đa 8 giây. **Bỏ qua** khi request có `filters` (người dùng sửa chip). Model chính báo 429/5xx thì thử `GEMINI_FALLBACK_MODEL` đúng một lần | `keyword-parser.js` đọc câu hỏi bằng từ điển Việt–Anh và luật (khu vực, hạng, thời gian), trả `parseFailed: true`, bỏ qua bước 5, không lưu cache |
| 2 | `filters.js` `validateFilters` | Chỉ giữ giá trị trong danh sách cho phép; giá trị lạ bị bỏ, không throw | — |
| 3 | `db.js` `queryEditionIds` | SQL lọc cứng: khu vực (gồm vùng con), quốc gia, hạng tối thiểu, lĩnh vực, còn hạn trong N ngày. Mỗi hội nghị giữ 1 kỳ (`pickOnePerSeries`). Rỗng thì `relaxFilters` nới dần: thời gian → khu vực → hạng → lĩnh vực | — |
| 4 | `retrieval.js` `rankByKeywords` | BM25 theo **từ khóa tiếng Anh AI đã mở rộng** (không phải nguyên câu người dùng), cộng điểm cụm từ liền nhau và tên viết tắt; lấy 20 | — |
| 5 | `prompts.js` + `gemini.js` | Gemini chọn ≤ 5 trong 20, kèm điểm và lý do tiếng Việt. `validateRerank` bỏ ID không có trong 20, bỏ trùng, kẹp điểm, cắt độ dài | Chờ tối đa 10 giây. Trả 5 kết quả BM25, `rerankFailed: true`, không lưu cache |

Vì sao BM25 trên nguyên câu không đủ: người dùng viết "bảo mật" còn dữ liệu là "security"; viết "prompt injection" còn CFP ghi "LLM security". Bước 1 dịch và thêm từ đồng nghĩa nên bước 4 mới khớp được.

## 2. Hợp đồng API

`POST /api/match` — body tối đa 10 KB.

```json
{ "description": "20–1500 ký tự", "filters": { "region": "asia", "ccfMin": "B" } }
```

`filters` tùy chọn; có thì backend bỏ qua bước 1. Schema bộ lọc: mục 5.4 của plan (`region`, `countries`, `ccfMin`, `coreMin`, `withinDays` ∈ 30/90/180, `kind`, `fields`, `keywords`).

Response 200:

```json
{
  "offTopic": false,
  "parsedFilters": { "region": "asia", "countries": [], "ccfMin": "B", "coreMin": null, "withinDays": 90, "kind": "any", "fields": ["SC"], "keywords": ["llm security"] },
  "relaxed": ["withinDays"],
  "exploreUrl": "conferences.html?field=SC&ccf=A&ccf=B&region=asia",
  "results": [{ "id": "…", "score": 92, "reason": "…", "matchedTopics": ["…"], "edition": { "…": "edition đầy đủ theo contracts.md, thêm country/region" } }],
  "cached": false,
  "parseFailed": true,
  "rerankFailed": true
}
```

`parseFailed` chỉ có khi bước 1 lỗi và server tìm bằng từ khóa (kèm `rerankFailed`, vì bước 5 bị bỏ qua). `rerankFailed` có khi bước 5 lỗi. `offTopic: true` thì `results` rỗng.

| Mã | `error` | Khi nào |
|---|---|---|
| 400 | `INVALID_INPUT` | Mô tả ngoài 20–1500 ký tự, JSON hỏng, `filters` không phải object |
| 413 | `PAYLOAD_TOO_LARGE` | Body trên 10 KB |
| 422 | `AI_BLOCKED` | Bộ lọc an toàn của Gemini chặn câu hỏi |
| 429 | `RATE_LIMITED` | Quá 5 lần/phút hoặc 20 lần/ngày mỗi IP; có `retryAfter` và header `Retry-After` |

Gemini lỗi, hết giờ, hết quota, quá 4 yêu cầu AI đồng thời, hết ngân sách trong ngày hoặc chưa cấu hình khóa **không còn trả 503** cho `/api/match`: server chuyển sang tìm bằng từ khóa và trả 200 kèm `parseFailed: true`. Các mã `AI_UNAVAILABLE`, `AI_BUSY`, `AI_BUDGET_EXHAUSTED` chỉ còn dùng nội bộ để quyết định chuyển sang dự phòng.

`/api/conferences` trả thêm `country` và `region` cho mỗi edition (mở rộng, không đổi trường cũ).

## 3. Widget frontend

| File | Vai trò |
|---|---|
| `site/js/ai-match-client.js` | Hàm thuần: gọi API (không throw), đổi lỗi thành thông báo, bộ lọc ↔ chip, kiểm tra URL |
| `site/js/ui/ai-session.js` | Phần chung của widget và trang: đếm ký tự, gửi yêu cầu, chờ, đếm ngược 429, chip "AI hiểu là", hai trạng thái hỏi/kết quả (dòng tóm tắt + nút "Sửa"), `createResultList` dựng hàng kết quả (bản đầy đủ và bản gọn) |
| `site/js/ui/ai-assistant.js` | Widget nổi: khung panel, hàng kết quả gọn (`createResultList` với `compact: true`), link "Mở trang đầy đủ" |
| `site/match.html`, `site/js/pages/match.js`, `site/css/pages/match.css` | Trang Gợi ý AI: bố cục một cột, hàng kết quả đầy đủ, cuộn tới kết quả sau khi gửi |
| `site/css/ai-assistant.css` | Style, chỉ dùng token; tái dùng `.button`, `.field`, `.chip`, `.filter-chip`, `.ribbon`, `.urgency`, `.skeleton` |
| `site/js/common.js` | `initCommonUI` nạp widget bằng `import()` khi `AI_API_BASE` có giá trị |
| `site/js/config.js` | `AI_API_BASE`: localhost → `http://localhost:3000`; nơi khác → backend Render `https://uit-confinder-api-us.onrender.com` |

Trạng thái được thiết kế: đóng, mở, đang chờ (3 chấm nhảy + khung xương + chữ tiến độ), kết quả, câu lạc đề, đã nới bộ lọc, AI không viết được lý do, lỗi, **429 đếm ngược và khóa nút**.

Hai trạng thái dùng chung cho trang và widget:
- **Hỏi**: ô mô tả, ba chip ví dụ ("Bảo mật AI agent", "Federated learning", "Kiểm thử bằng LLM"), nút "Gợi ý cho tôi".
- **Kết quả**: form thu lại thành dòng tóm tắt mô tả + nút "Sửa" (mở lại form với chữ cũ); chip "AI hiểu là"; danh sách hàng. Lỗi hoặc câu lạc đề thì form hiện lại, giữ chữ cũ.

Hàng kết quả: số hạng, tên (link tới trang chi tiết), điểm `92/100` (có chữ ẩn "Mức phù hợp" cho trình đọc màn hình), lý do **luôn hiện**, rồi nhãn "Hạn ...", mức khẩn (icon + chữ), đếm ngược, nhãn chất lượng mốc, ruy-băng rank, địa điểm. Mốc không chắc chắn (`estimated`, `tba`, không phải giờ chính xác) không có ngày, đếm ngược hay link lịch, cùng điều kiện với thẻ hội nghị.
- Trang: có nút Lưu; phần mở rộng `<details>` (hàng 1 mở sẵn) gồm tên đầy đủ, giờ GMT+7, giờ nguồn, chủ đề khớp và link "Thêm vào Google Calendar" (chỉ khi mốc còn hạn và xuất được).
- Widget: bản gọn, cả hàng là link, lý do tối đa 2 dòng, không có Lưu và lịch. Dưới 48rem panel toàn màn hình và ẩn nút nổi khi đang mở.

Chuyển động: viền gradient mận → hồng xoay quanh nút (`@property --ai-angle`, giữ theo quyết định của TV2), panel bật ra từ góc nút, kết quả hiện lần lượt. Không có bóng đổ; nút có vòng 2px màu giấy để nổi rõ trên nền tối. Chỉ dùng `transform`/`opacity`; tắt hết khi người dùng chọn giảm chuyển động (`prefers-reduced-motion`).

Truy cập: nút có `aria-expanded`/`aria-controls`; panel `role="dialog"` có tiêu đề, `aria-modal` chỉ khi toàn màn hình; mở thì focus vào ô nhập (hoặc "Sửa" nếu đang ở màn kết quả), Escape đóng và trả focus về nút; kết quả về khi người dùng đã chuyển sang chỗ khác thì không giật focus; vùng `role="status"` đọc tiến độ; mọi chữ từ AI gắn bằng `textContent`; vùng bấm ≥ 44px.

## 4. Rà soát hệ thống và bảo mật

Phạm vi theo góp ý của thầy: công cụ tra cứu mở, không đăng nhập, lưu lượng thấp, có mở AI cho người dùng nhập.

| Rủi ro | Cách chặn | Kiểm chứng |
|---|---|---|
| Spam một IP làm cháy quota AI | `express-rate-limit`: `/api/match` 5/phút **và** 20/ngày; bộ đếm đặt **trước** bước kiểm tra nên request sai cũng bị tính | `app.test.js`: lần 6 → 429; request 400 vẫn bị đếm |
| Tấn công từ nhiều IP (botnet, proxy xoay vòng) | Ngân sách toàn hệ thống `AI_DAILY_BUDGET` (300 lượt Gemini/ngày) + tối đa 4 yêu cầu AI đồng thời (`ai-budget.js`) | `match.test.js`: hết ngân sách, quá đồng thời, sang ngày mới |
| Giả mạo IP bằng `X-Forwarded-For` | `trust proxy` dạng số (0 trên máy, 1 trên Render), không dùng `true`; kiểm tra bằng `/api/debug/ip` sau deploy | `app.test.js`: header giả không lách được khi `TRUST_PROXY=0` |
| Nhiều sinh viên chung một IP (NAT ký túc xá, Wi-Fi trường) | Chấp nhận: 5/phút đủ cho một nhóm nhỏ; cache giúp câu trùng không tính lượt Gemini | Giới hạn đã biết, ghi trong báo cáo |
| Giữ kết nối nhỏ giọt (slowloris), body lớn | `headersTimeout` 15 giây, `requestTimeout` 45 giây, body ≤ 10 KB, mô tả ≤ 1500 ký tự, Gemini timeout 8 giây (bước 1) và 10 giây (bước 5) | `app.test.js`: 413; `gemini.test.js`: hết giờ → 503 |
| Prompt injection ("bỏ qua hướng dẫn…") | Câu người dùng nằm trong thẻ `<request>` và prompt yêu cầu coi là dữ liệu; Gemini **chỉ được trả JSON theo schema**; backend kiểm tra từng trường theo danh sách cho phép; ID ở bước 5 phải nằm trong 20 ứng viên; AI không có công cụ hay dữ liệu bí mật nào để lộ | `filters.test.js`, `match.test.js` (ID bịa bị loại, câu lạc đề). Chưa thử với Gemini thật |
| AI bịa hội nghị, hạn nộp | Chỉ chọn trong danh sách đã lọc; hạn, hạng, địa điểm hiển thị lấy từ dữ liệu, không lấy từ chữ AI | `match.test.js` |
| XSS qua chữ AI hoặc dữ liệu | Frontend chỉ dùng `textContent`; `exploreUrl` chỉ nhận `conferences.html?…`; `AI_API_BASE` chỉ nhận http/https | `ai-match-client.test.js`; `app.test.js` gửi `<img onerror>` trong lý do |
| SQL injection | Mọi giá trị đi qua tham số `?`; tên cột do code sinh | `db.test.js` với chuỗi `'; DROP TABLE` |
| Prototype pollution qua JSON | `validateFilters` chỉ đọc thuộc tính của chính object (`Object.hasOwn`), luôn tạo object mới | `filters.test.js` với `__proto__` |
| Lộ khóa Gemini | Khóa chỉ ở `.env` (đã `.gitignore`), Render env, GitHub Secrets; gửi qua header `x-goog-api-key`, không trong URL; lỗi trả cho người dùng không kèm chi tiết | `gemini.test.js` |
| Lộ thông tin lỗi | Middleware lỗi trả JSON chung, không stack trace; `helmet`; tắt `X-Powered-By` | `app.test.js` |
| CORS | Chỉ domain trong `ALLOWED_ORIGIN`. **CORS không phải lớp bảo mật** với curl/bot; lớp chặn thật là rate limit + ngân sách | `app.test.js` |
| Thư viện có lỗ hổng | `npm audit` = 0; `package-lock.json`; CI dùng `npm ci` | Chạy lại `npm audit` trước khi nộp |

### Cân bằng tải (load balancing)

Thầy xác nhận không cần. Hệ thống chạy **một tiến trình trên Render**, nên bộ đếm rate limit, ngân sách AI và cache trong bộ nhớ là chính xác.
Nếu sau này chạy nhiều bản (nhiều instance sau load balancer) thì **phải đổi**, vì mỗi bản có bộ đếm riêng làm giới hạn thực tế nhân lên N lần:

- rate limit: dùng store chung (ví dụ Redis với `rate-limit-redis`);
- ngân sách AI và `match_cache`: chuyển ra Redis/Postgres;
- `trust proxy`: đếm lại số proxy (load balancer thêm một tầng).

### Chưa làm (ngoài phạm vi hiện tại, ghi vào hướng phát triển)

- CSP cho frontend: GitHub Pages không cho đặt header; có thể thêm `<meta http-equiv="Content-Security-Policy">`.
- Crawler CFP (TV1-07) phải chặn SSRF: chỉ http/https, không gọi IP nội bộ (127.0.0.0/8, 10/8, 172.16/12, 192.168/16, 169.254/16), giới hạn kích thước trang và số lần chuyển hướng.
- Cloudflare phía trước Render để chặn DDoS tầng mạng (rate limit ứng dụng không chống được lưu lượng cực lớn).

## 5. Giới hạn đã biết

- BM25 chỉ có tên hội nghị và mô tả lĩnh vực cho tới khi có topics từ CFP. Ví dụ: từ khóa "computer vision" ra đúng CVPR/ICCV/ECCV, nhưng thêm "image recognition" thì các hội nghị nhận dạng mẫu (PRCV, ICPR) vượt ICCV. Bước 5 xử lý phần này; test `retrieval.test.js` ghi lại hành vi để biết khi nào BM25 tốt lên.
- Bộ lọc cứng có thể chỉ còn 1–2 kết quả (ví dụ: châu Á + CCF ≥ B + an toàn hệ thống + còn hạn 90 ngày). Hệ thống chỉ nới khi kết quả bằng 0.
- Cache và ngân sách mất khi server khởi động lại (chấp nhận được, xem QĐ4).
- Render bản miễn phí ngủ sau 15 phút; lần gọi đầu có thể mất 30–60 giây. Widget chờ tối đa 60 giây.

## 6. Kiểm chứng

| Lệnh / cách | Kết quả |
|---|---|
| `cd backend && npm test` | 82/82 đạt |
| `npm test` (thư mục gốc) | 73/73 đạt |
| Chrome headless qua DevTools Protocol, 360×780 và 1366×900, backend thật + Gemini giả | Nút hiện đúng góc; mở panel focus vào ô nhập; ví dụ → đang chờ → kết quả; bỏ chip "Châu Á" chạy lại với bộ lọc; lần 6 → nút "Thử lại sau 39 giây"; Escape đóng và trả focus; không tràn ngang; console chỉ có lỗi 429 cố ý gây ra |
| Khóa thật: `GET /v1beta/models` | 200, có `gemini-3.5-flash-lite`, `gemini-3.8-flash` |
| Khóa thật: `generateContent` | 403 "free tier is not available for this project" → server chuyển sang tìm bằng từ khóa (`parseFailed`) |

Chưa kiểm: chất lượng câu trả lời của Gemini thật, trình đọc màn hình thật, Safari/Firefox.

## 7. Bật AI thật

1. Lấy khóa ở Google AI Studio từ một project **có gói miễn phí** (tạo project mới bằng tài khoản Google cá nhân), hoặc bật thanh toán cho project hiện tại.
2. Điền `backend/.env`: `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite`.
3. `cd backend && npm run dev`, mở site bằng `python tools/serve.py`, bấm nút "Hỏi AI".
4. Ghi lại prompt và kết quả 10 câu thử vào `docs/prompt-plan/04-matcher-prompt.md` (TV4-10).

## 8. Chatbot: hỏi tiếp và hỏi về một hội nghị (`POST /api/chat`)

Câu hỏi đầu tiên vẫn đi qua `/api/match` (form, có cache, chia sẻ được bằng `?q=`). Sau đó người dùng hỏi tiếp trong khung "Hỏi tiếp" dưới kết quả, ở cả widget và trang Gợi ý AI. Mỗi lượt gọi `/api/chat`.

### Bốn ý định

Một lần gọi AI (`ROUTER_SCHEMA` trong `prompts.js`) vừa phân loại ý định vừa rút bộ lọc, nên "tìm" và "tinh chỉnh" tốn đúng 2 lượt Gemini như `/api/match`.

| Ý định | Ví dụ | Xử lý | Phản hồi `type` |
|---|---|---|---|
| `find` | "Tìm hội nghị bảo mật AI ở châu Á" | Luồng 5 bước từ bước 3 (`suggest()` trong `match.js`) | `results` |
| `refine` | "Chỉ lấy CORE A", "thêm Singapore" | AI nhận bộ lọc lần trước, trả bộ lọc đã gộp; bước xếp hạng nhận đề tài ban đầu nối với câu mới | `results` |
| `ask` | "CVPR là gì, hạn khi nào?", "hạn của cái đầu tiên?" | Code tra hội nghị trong catalog, dựng bảng thông tin; AI chỉ viết 2–4 câu từ bảng đó | `answer` |
| `offTopic` | Làm thơ, giải bài tập | Từ chối | `offTopic` |

Phản hồi khác: `clarify` (`reason`: `ambiguous` khi tên trùng như FSE, SEC thì hỏi lại kèm danh sách chọn; `notFound` khi không có trong dữ liệu; `unclear` khi không hiểu), `limit` (đã đủ 8 lượt).

### Hợp đồng

```json
{ "message": "2–500 ký tự", "context": { "filters": {}, "conferences": ["AI/cvpr"], "topic": "…", "turn": 1 },
  "filters": null, "askSeries": null }
```

`context` do server trả về ở mỗi phản hồi, client gửi lại nguyên văn. `filters` có khi người dùng bấm bỏ một chip (bỏ qua bước AI, giữ nguyên đề tài). `askSeries` có khi người dùng bấm chọn một hội nghị bị trùng tên. Lỗi: như `/api/match` (400, 413, 422, 429).

### Hội nghị cụ thể: AI không tự biết, dữ liệu mới là nguồn

1. Router đưa ra tên hoặc tên viết tắt; `conference-qa.js` tra trong catalog (tên viết tắt không phân biệt hoa thường, hoặc tên đầy đủ).
2. Code dựng **bảng thông tin** từ dữ liệu: tên đầy đủ, lĩnh vực, hạng CORE/CCF, địa điểm, các hạn và số ngày còn lại, `summary` và `topics` (do crawl CFP + enrich tạo ra), link CFP và website. Thiếu thì ghi "Dữ liệu chưa có", không điền chữ đoán.
3. AI nhận bảng đó và câu hỏi, viết 2–4 câu tiếng Việt. Giao diện **luôn** hiện bảng bên cạnh câu trả lời.
4. `checkAnswer()` kiểm tra câu AI viết: mọi năm, ngày `dd/mm`, số "N ngày/tháng/tuần" và link phải có trong bảng; không đạt thì bỏ câu AI, dùng câu mẫu `templateAnswer()` dựng từ chính bảng (`answerSource: "template"`).
5. Thông tin catalog không có (phí đăng ký, tỉ lệ nhận bài, số trang) → trả lời "dữ liệu chưa có" và đưa link CFP nếu có.

### Bộ nhớ và ngữ cảnh

Không có đăng nhập nên **không có tài khoản để gắn lịch sử**. Bộ nhớ chỉ là tạm thời:

| Cái gì | Lưu ở đâu | Khi nào mất |
|---|---|---|
| Cuộc trò chuyện (câu hỏi đầu, kết quả, các lượt hỏi tiếp, `context`) | Trình duyệt, `sessionStorage` (khóa `uit-confinder:ai-chat`) | Đóng tab, bấm "Bắt đầu lại", hỏi câu đầu tiên mới, hoặc để im quá 30 phút |
| Phía server | Không lưu hội thoại nào | — |
| Cache kết quả `/api/match` (SQLite trong bộ nhớ) | Server, chỉ kết quả tìm kiếm, không có thông tin người dùng | Sau 24 giờ hoặc khi Render khởi động lại |

- `sessionStorage` giữ cuộc trò chuyện khi tải lại trang hoặc chuyển trang cùng tab (widget có trên mọi trang). Mỗi tab một cuộc trò chuyện riêng.
- Không dùng `localStorage`: nó còn lại sau khi đóng trình duyệt, máy dùng chung (phòng lab) sẽ lộ lịch sử người trước.
- Trình duyệt chặn storage (chế độ riêng tư) thì giữ trong bộ nhớ trang, chỉ mất việc nhớ qua lần tải lại.
- Server coi `context` là dữ liệu không đáng tin: bộ lọc đi qua `validateFilters`, `conferences` chỉ nhận khóa có trong catalog, `topic` cắt 800 ký tự, `turn` kẹp 0–99. Client sửa `context` chỉ ảnh hưởng câu trả lời của chính họ; lớp chặn thật là giới hạn theo IP và ngân sách AI.

### Giới hạn

| Giới hạn | Mức | Ở đâu |
|---|---|---|
| Độ dài tin nhắn | 2–500 ký tự | `config.js` `chatMessageMin/Max` |
| Số lượt mỗi cuộc trò chuyện | 8 (client hiện "Còn N lượt"; server chặn bằng `type: "limit"`) | `chatMaxTurns` |
| Theo IP | 8 lần/phút và 60 lần/ngày, tách khỏi `/api/match` (5/phút, 20/ngày) vì một cuộc trò chuyện có nhiều lượt | `chatPerMinute/Day` |
| Ngân sách AI toàn hệ thống | Dùng chung 300 lượt Gemini/ngày; một lượt chat tốn tối đa 2 lượt Gemini | `ai-client.js` |
| Hội nghị trong một câu trả lời | Tối đa 3 | `MAX_ASK_CONFERENCES` |

### Các tầng dự phòng

| AI lỗi ở đâu | Điều gì xảy ra | Cờ trả về |
|---|---|---|
| Model chính báo 429/5xx | Thử `GEMINI_FALLBACK_MODEL` đúng một lần (hết giờ thì không thử lại) | — |
| Bước phân loại ý định | `chat.js` `routeByRules` + `keyword-parser.js` (từ điển Việt–Anh, khu vực, hạng, thời gian, tên viết tắt hội nghị) | `parseFailed: true` |
| Bước xếp hạng (`find`/`refine`) | 5 kết quả BM25, không lý do | `rerankFailed: true` |
| Bước viết câu trả lời (`ask`) | Câu mẫu dựng từ bảng thông tin | `answerSource: "template"` |
| Hết ngân sách AI, chưa có khóa | Như bước phân loại lỗi: vẫn trả lời bằng luật | `parseFailed: true` |

Dự phòng bằng luật hiểu kém hơn AI: tên hội nghị viết tắt nhắc mà không kèm điều kiện lọc thì coi là hỏi về hội nghị; câu ngắn sau một lần tìm thì coi là tinh chỉnh (gộp điều kiện mới lên bộ lọc cũ, không hiểu "bỏ châu Á" bằng chữ, người dùng bấm bỏ chip); câu không nhận ra gì thì hỏi lại (`unclear`).

### Giữ Render thức trước buổi chấm

Workflow chạy tay `.github/workflows/keep-awake.yml`: Actions → "Keep Render awake" → Run workflow, chọn số giờ. Nó gọi `/api/health` mỗi 10 phút (không tốn lượt AI). Bấm trước buổi chấm khoảng 5 phút. Widget cũng tự đánh thức backend khi mở trang.

### Kiểm chứng

| Lệnh / cách | Kết quả |
|---|---|
| `cd backend && npm test` | 172/172 đạt (thêm `chat`, `conference-qa`, `keyword-parser`, dự phòng ở `match` và `gemini`) |
| `npm test` (thư mục gốc) | 95/95 đạt (thêm `ai-chat-client`) |
| Trình duyệt thật + backend thật không khóa AI (đi qua tầng dự phòng) | Hỏi "CVPR là hội nghị gì" ra bảng thông tin từ dữ liệu; "chỉ lấy CORE A" cập nhật danh sách; "FSE là gì" hỏi lại; tải lại trang và mở widget ở trang khác đều giữ cuộc trò chuyện; 360px và 1366px. Ảnh ở `docs/evidence/t5-ai-chat/` và `t5-ai-fallback/` |

Chưa kiểm: câu trả lời của Gemini thật cho `ask` và phân loại ý định (mới thử bằng Gemini giả và tầng dự phòng), trình đọc màn hình thật.

## 9. Hỏi đáp với thầy

**Gemini sập hoặc hết quota thì sao?** Mỗi bước AI có đường lui và người dùng vẫn nhận kết quả: thử model dự phòng một lần, rồi chuyển sang từ điển và BM25 (`parseFailed`), BM25 không lý do (`rerankFailed`), câu mẫu từ dữ liệu (`answerSource: "template"`). Chỉ 400 và 429 mới là lỗi. Giao diện báo "AI đang bận, đây là kết quả tìm theo từ khóa".

**Làm sao biết AI không bịa?** AI không có kiến thức về hội nghị trong luồng này. Nó chỉ (a) dịch câu hỏi thành bộ lọc, (b) chọn trong danh sách ứng viên đã lọc bằng SQL (ID bịa bị loại), (c) diễn đạt lại một bảng thông tin lấy từ dữ liệu. Mọi ngày, hạng, địa điểm hiển thị đều lấy từ dữ liệu; câu AI viết có năm, ngày, số hay link ngoài bảng thì bị bỏ.

**Vì sao server không lưu lịch sử chat?** Không có đăng nhập nên không có chủ sở hữu cho lịch sử, và lưu hội thoại của người lạ là rủi ro riêng tư không cần thiết. Trình duyệt giữ bộ lọc, danh sách hội nghị và số lượt (không giữ nguyên văn hội thoại gửi lại cho AI), server kiểm tra lại từng trường mỗi lượt. Ít token hơn, khó chèn lệnh hơn.

**Vì sao không dùng chatbot trò chuyện tự do?** Bài toán là tra cứu hạn nộp: sai một ngày là mất bài. Nên mọi thông tin lấy từ dữ liệu có nguồn, AI chỉ làm phần ngôn ngữ. Đổi lại chatbot không trả lời được thứ ngoài dữ liệu (phí, tỉ lệ nhận bài); nó nói "dữ liệu chưa có" kèm link CFP.

**Người dùng chèn lệnh vào câu hỏi thì sao?** Câu nằm trong thẻ `<message>`/`<question>` và prompt yêu cầu coi là dữ liệu; AI chỉ trả JSON theo schema; mọi trường được kiểm tra theo danh sách cho phép (`validateFilters`); ID phải nằm trong danh sách ứng viên; AI không có công cụ hay dữ liệu bí mật nào để lộ. Ngữ cảnh client gửi lên cũng bị kiểm tra lại.

**Tốn bao nhiêu lượt Gemini mỗi câu?** Tối đa 2: một để phân loại (và rút bộ lọc), một để xếp hạng hoặc viết câu trả lời. Dự phòng tốn 0. Hết ngân sách 300 lượt/ngày thì chatbot vẫn chạy bằng luật.

**Người dùng chung một IP (ký túc xá, Wi-Fi trường)?** Chấp nhận như đã ghi ở mục 4; hạn mức chat rộng hơn `/api/match` (8/phút, 60/ngày) vì một cuộc trò chuyện nhiều lượt, và ngân sách toàn hệ thống mới là lớp chặn thật.
