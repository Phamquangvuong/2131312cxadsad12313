const { MB } = require("./dist");

const BANK = process.env.BANK_CODE || "MB";
const STK = process.env.BANK_ACCOUNT || process.env.MB_USERNAME;
const USERNAME = process.env.MB_USERNAME;
const PASSWORD = process.env.MB_PASSWORD;
const EXPIRE_TIME = Number(process.env.EXPIRE_MINUTES || 2) * 60 * 1000;
const LOGIN_TTL = 5 * 60 * 1000;

const store = globalThis.__mbbank_api_store || (globalThis.__mbbank_api_store = {
  payments: [],
  mb: null,
  lastLogin: 0,
});

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function json(res, status, data) {
  setCors(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(data));
}

function getUrl(req) {
  const proto = req.headers["x-forwarded-proto"] || "https";
  const host = req.headers.host || "localhost";
  return new URL(req.url, `${proto}://${host}`);
}

function formatDate(d) {
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}

function normalizeText(value) {
  return String(value || "").toLowerCase().replace(/\s/g, "");
}

function moneyToNumber(value) {
  return Number(String(value || "0").replace(/[^0-9.-]/g, "")) || 0;
}

function cleanPayments() {
  const now = Date.now();

  for (const p of store.payments) {
    if (p.status === "pending" && now - p.createdAt > EXPIRE_TIME) {
      p.status = "expired";
    }
  }

  store.payments = store.payments.filter((p) => {
    if (p.status !== "expired") return true;
    return now - p.createdAt <= 10 * 60 * 1000;
  });
}

function requireEnv() {
  const missing = [];
  if (!USERNAME) missing.push("MB_USERNAME");
  if (!PASSWORD) missing.push("MB_PASSWORD");
  if (!STK) missing.push("BANK_ACCOUNT");

  if (missing.length) {
    const error = new Error(`Missing env: ${missing.join(", ")}`);
    error.statusCode = 500;
    throw error;
  }
}

async function initMB() {
  requireEnv();

  if (!store.mb || Date.now() - store.lastLogin > LOGIN_TTL) {
    store.mb = new MB({
      username: USERNAME,
      password: PASSWORD,
    });

    await store.mb.login();
    store.lastLogin = Date.now();
  }

  return store.mb;
}

async function getHistory() {
  const mb = await initMB();
  const balance = await mb.getBalance();
  const accountNumber = balance?.balances?.[0]?.number || STK;

  const today = new Date();
  const from = new Date();
  from.setDate(today.getDate() - 3);

  const history = await mb.getTransactionsHistory({
    accountNumber,
    fromDate: formatDate(from),
    toDate: formatDate(today),
  });

  return Array.isArray(history) ? history : [];
}

function createPayment(url) {
  const amount = Math.max(1000, Number(url.searchParams.get("amount")) || 10000);
  const noteFromQuery = url.searchParams.get("note");
  const note = (noteFromQuery || `nap${Date.now()}`)
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 50);

  const qr = `https://img.vietqr.io/image/${BANK}-${STK}-compact2.png?amount=${amount}&addInfo=${encodeURIComponent(note)}`;

  const oldIndex = store.payments.findIndex((p) => p.note === note);
  const payment = {
    note,
    amount,
    status: "pending",
    createdAt: Date.now(),
  };

  if (oldIndex >= 0) store.payments[oldIndex] = payment;
  else store.payments.push(payment);

  return { qr, note, amount, expireAfterMs: EXPIRE_TIME };
}

async function checkPayment(note) {
  cleanPayments();

  if (!note) return { status: "missing_note" };

  const payment = store.payments.find((p) => p.note === note);
  if (!payment) return { status: "not_found" };

  if (payment.status !== "pending") {
    return { status: payment.status, note: payment.note, amount: payment.amount };
  }

  if (Date.now() - payment.createdAt > EXPIRE_TIME) {
    payment.status = "expired";
    return { status: "expired", note: payment.note, amount: payment.amount };
  }

  const history = await getHistory();
  const expectedNote = normalizeText(note);

  const found = history.find((tx) => {
    const desc = normalizeText(tx.transactionDesc);
    const creditAmount = moneyToNumber(tx.creditAmount);
    const sameNote = desc.includes(expectedNote);
    const sameAmount = !payment.amount || creditAmount === Number(payment.amount);
    return sameNote && sameAmount;
  });

  if (found) {
    payment.status = "paid";
    payment.paidAt = Date.now();
    payment.transaction = {
      postDate: found.postDate,
      transactionDate: found.transactionDate,
      creditAmount: found.creditAmount,
      refNo: found.refNo,
      transactionDesc: found.transactionDesc,
    };
  }

  return {
    status: payment.status,
    note: payment.note,
    amount: payment.amount,
    transaction: payment.transaction || null,
  };
}

module.exports = async (req, res) => {
  setCors(res);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }

  const url = getUrl(req);
  const pathname = url.pathname.replace(/\/$/, "") || "/";

  try {
    cleanPayments();

    if (pathname === "/" || pathname === "/home") {
      return json(res, 200, {
        name: "MB BANK API",
        runtime: "Vercel Serverless",
        totalPayments: store.payments.length,
        time: new Date().toISOString(),
        endpoints: {
          create: "/create?amount=10000",
          check: "/check?note=nap...",
        },
      });
    }

    if (pathname === "/create") {
      return json(res, 200, createPayment(url));
    }

    if (pathname === "/check") {
      const note = url.searchParams.get("note");
      const result = await checkPayment(note);
      return json(res, 200, result);
    }

    return json(res, 404, {
      status: "not_found",
      message: "Endpoint not found. Use /home, /create, or /check.",
    });
  } catch (err) {
    return json(res, err.statusCode || 500, {
      status: "error",
      message: err.message || "Unknown error",
    });
  }
};
