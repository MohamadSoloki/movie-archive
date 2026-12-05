# آزمایش کاتالوگ با Render

این نسخه دیتابیس ابری ندارد. سرویس Render فقط درخواست کاتالوگ و پاسخ برنامه را در لحظه عبور می‌دهد. اگر برنامه بسته باشد، سایت پیام عدم دسترسی می‌دهد. یک نمونه از سرویس و یک کامپیوتر متصدی برای این آزمایش در نظر گرفته شده‌اند.

## ساخت سرویس

از شاخهٔ `Render` در Render یک Blueprint بساز. فایل `render.yaml` تنظیمات را اعمال می‌کند و مقدار تصادفی `MOVIE_ARCHIVE_RENDER_TOKEN` تولید می‌شود.

اگر دستی می‌سازی، **New → Web Service** را انتخاب کن.

| فیلد | مقدار |
|---|---|
| Branch | `Render` |
| Runtime | Node |
| Root Directory | خالی |
| Build Command | `node --check src/render-relay.js` |
| Start Command | `npm run start:render` |
| Health Check Path | `/healthz` |
| Environment | `SKIP_INSTALL_DEPS=true` و `MOVIE_ARCHIVE_RENDER_TOKEN` با یک مقدار تصادفی محرمانهٔ دست‌کم ۳۲ کاراکتری |

در ساخت دستی می‌توانی مقدار توکن را با `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` تولید کنی و داخل Environment سرویس بگذاری. آن را در مخزن یا چت قرار نده.

## اجرای برنامهٔ متصدی روی ویندوز

در PowerShell و از پوشهٔ پروژه روی شاخهٔ `Render` اجرا کن. مقدار نمونهٔ URL را با آدرس سرویس خودت عوض کن. توکن را وقتی پاورشل خواست در همان پاورشل وارد کن.

```powershell
npm ci
$env:MOVIE_ARCHIVE_RENDER_URL = 'https://movie-archive-catalog.onrender.com'
$renderTokenInput = Read-Host 'Render relay token' -AsSecureString
$env:MOVIE_ARCHIVE_RENDER_TOKEN = [System.Net.NetworkCredential]::new('', $renderTokenInput).Password
try {
    npm start
} finally {
    Remove-Item Env:MOVIE_ARCHIVE_RENDER_TOKEN, Env:MOVIE_ARCHIVE_RENDER_URL -ErrorAction SilentlyContinue
}
```

در برنامه ابتدا **روشن کردن کاتالوگ** و سپس **باز کردن برای اینترنت مشتری** را بزن. برای آزمایش از گوشی با وای‌فای خاموش، آدرس Render را باز کن و یک لیست آزمایشی بفرست. سپس برنامه را ببند و ناموجود شدن کاتالوگ را ببین. تنظیمات درخواست لیست و کد ارسال داخل برنامه اعمال می‌شوند.

اگر سرویس رایگان خوابیده باشد، اولین اتصال ممکن است تا حدود یک دقیقه طول بکشد. سرویس Render باید در هر دو شبکهٔ متصدی و مشتری قابل دسترسی باشد.

[Web Services](https://render.com/docs/web-services) · [پلن رایگان Render](https://render.com/docs/free)
