# MBBank API chạy trên Vercel

## Cấu trúc

```txt
.
├── dist
│   ├── index.js
│   ├── index.d.ts
│   └── index.js.map
├── obf.js
├── package.json
├── package-lock.json
└── vercel.json
```

## Biến môi trường trên Vercel

Vào Vercel → Project → Settings → Environment Variables và thêm:

```env
MB_USERNAME=097xxxxxxxx
MB_PASSWORD=your_mb_password
BANK_CODE=MB
BANK_ACCOUNT=097xxxxxxxx
EXPIRE_MINUTES=2
```

## Endpoint

- `GET /home`
- `GET /create?amount=10000`
- `GET /check?note=nap...`

## Lưu ý

Serverless trên Vercel không giữ RAM ổn định sau cold start. Bản này dùng `globalThis` nên chạy được khi function còn warm, nhưng production nên dùng Vercel KV / Redis / database để lưu `payments`.
