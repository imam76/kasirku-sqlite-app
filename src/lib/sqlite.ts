import initSqlJs from 'sql.js'
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url'
import type { Product, Transaction, TransactionItem, StockPurchase } from '@/types'

let initPromise: Promise<void> | null = null
type Row = unknown[]
type ExecItem = { columns: string[]; values: Row[] }
type Database = {
  run: (sql: string, params?: unknown[]) => void
  exec: (sql: string, params?: unknown[]) => ExecItem[]
  export: () => Uint8Array
}
type SQLModule = { Database: new (data?: Uint8Array) => Database }
let SQL: SQLModule
let db: Database

const KEY = 'pos-sqlite-db'

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const len = bin.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

function bytesToB64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, i + chunk)
    binary += String.fromCharCode.apply(null, Array.from(sub) as unknown as number[])
  }
  return btoa(binary)
}

async function init() {
  if (initPromise) return initPromise
  initPromise = (async () => {
    const mod = (await initSqlJs({ locateFile: () => wasmUrl })) as unknown as SQLModule
    SQL = mod
    const saved = localStorage.getItem(KEY)
    if (saved) {
      const data = b64ToBytes(saved)
      db = new SQL.Database(data)
    } else {
      db = new SQL.Database()
      ensureSchema()
      persist()
    }
  })()
  return initPromise
}

function ensureSchema() {
  db.run(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      purchase_price REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      stock INTEGER NOT NULL DEFAULT 0,
      sku TEXT UNIQUE NOT NULL,
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      transaction_number TEXT UNIQUE NOT NULL,
      total_amount REAL NOT NULL DEFAULT 0,
      payment_amount REAL NOT NULL DEFAULT 0,
      change_amount REAL NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS transaction_items (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      price REAL NOT NULL,
      purchase_price REAL NOT NULL,
      quantity INTEGER NOT NULL,
      subtotal REAL NOT NULL,
      profit REAL NOT NULL,
      created_at TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_ti_tx ON transaction_items(transaction_id);
    CREATE INDEX IF NOT EXISTS idx_tx_created ON transactions(created_at);
    CREATE TABLE IF NOT EXISTS stock_purchases (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      product_name TEXT NOT NULL,
      sku TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      cost_per_unit REAL NOT NULL,
      total_cost REAL NOT NULL,
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_sp_product ON stock_purchases(product_id);
    CREATE INDEX IF NOT EXISTS idx_sp_created ON stock_purchases(created_at);
  `)
}

function persist() {
  const data = db.export()
  const b64 = bytesToB64(data)
  localStorage.setItem(KEY, b64)
}

function uuid() {
  return crypto.randomUUID()
}

function mapRows<T>(res: ExecItem): T[] {
  const rows: T[] = []
  const cols = res.columns
  for (const row of res.values) {
    const obj: Record<string, unknown> = {}
    for (let i = 0; i < cols.length; i++) obj[cols[i]] = row[i]
    rows.push(obj as T)
  }
  return rows
}

export const dbApi = {
  ready: async () => {
    await init()
  },
  getProductsByName: async (): Promise<Product[]> => {
    await init()
    const res = db.exec(`SELECT * FROM products ORDER BY name ASC`)
    if (!res.length) return []
    return mapRows<Product>(res[0])
  },
  getProductsByCreated: async (): Promise<Product[]> => {
    await init()
    const res = db.exec(`SELECT * FROM products ORDER BY created_at DESC`)
    if (!res.length) return []
    return mapRows<Product>(res[0])
  },
  upsertProduct: async (data: Omit<Product, 'id' | 'created_at' | 'updated_at'> & { id?: string; purchase_quantity?: number }) => {
    await init()
    const now = new Date().toISOString()
    if (data.id) {
      db.run(
        `UPDATE products SET name=?, purchase_price=?, selling_price=?, stock=?, sku=?, updated_at=? WHERE id=?`,
        [data.name, data.purchase_price, data.selling_price, data.stock, data.sku, now, data.id]
      )
      if (data.purchase_quantity && data.purchase_quantity > 0) {
        const spId = uuid()
        const total = data.purchase_price * data.purchase_quantity
        db.run(
          `INSERT INTO stock_purchases (id, product_id, product_name, sku, quantity, cost_per_unit, total_cost, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [spId, data.id, data.name, data.sku, data.purchase_quantity, data.purchase_price, total, now, now]
        )
      }
    } else {
      const id = uuid()
      db.run(
        `INSERT INTO products (id, name, purchase_price, selling_price, stock, sku, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, data.name, data.purchase_price ?? 0, data.selling_price ?? 0, data.stock ?? 0, data.sku, now, now]
      )
      if (data.purchase_quantity && data.purchase_quantity > 0) {
        const spId = uuid()
        const total = (data.purchase_price ?? 0) * data.purchase_quantity
        db.run(
          `INSERT INTO stock_purchases (id, product_id, product_name, sku, quantity, cost_per_unit, total_cost, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [spId, id, data.name, data.sku, data.purchase_quantity, data.purchase_price ?? 0, total, now, now]
        )
      }
    }
    persist()
  },
  deleteProduct: async (id: string) => {
    await init()
    db.run(`DELETE FROM products WHERE id=?`, [id])
    persist()
  },
  createTransaction: async ({
    items,
    paymentAmount
  }: {
    items: { product: Product; quantity: number }[]
    paymentAmount: number
  }): Promise<{ transaction: Transaction; items: TransactionItem[] }> => {
    await init()
    const now = new Date().toISOString()
    const id = uuid()
    const transaction_number = `TRX-${Date.now()}`
    const total = items.reduce((s, i) => s + i.product.selling_price * i.quantity, 0)
    const change = paymentAmount - total
    db.run(
      `INSERT INTO transactions (id, transaction_number, total_amount, payment_amount, change_amount, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, transaction_number, total, paymentAmount, change, now]
    )
    const txItems: TransactionItem[] = []
    for (const it of items) {
      const tiId = uuid()
      const subtotal = it.product.selling_price * it.quantity
      const profit = (it.product.selling_price - it.product.purchase_price) * it.quantity
      db.run(
        `INSERT INTO transaction_items (id, transaction_id, product_id, product_name, price, purchase_price, quantity, subtotal, profit, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [tiId, id, it.product.id, it.product.name, it.product.selling_price, it.product.purchase_price, it.quantity, subtotal, profit, now]
      )
      db.run(`UPDATE products SET stock = stock - ? WHERE id=?`, [it.quantity, it.product.id])
      txItems.push({
        id: tiId,
        transaction_id: id,
        product_id: it.product.id,
        product_name: it.product.name,
        price: it.product.selling_price,
        purchase_price: it.product.purchase_price,
        quantity: it.quantity,
        subtotal,
        profit,
        created_at: now
      })
    }
    persist()
    return {
      transaction: {
        id,
        transaction_number,
        total_amount: total,
        payment_amount: paymentAmount,
        change_amount: change,
        created_at: now
      },
      items: txItems
    }
  },
  getTransactionsWithItems: async (offset: number, limit: number): Promise<{ data: (Transaction & { items: TransactionItem[] })[]; totalCount: number }> => {
    await init()
    const res = db.exec(`SELECT * FROM transactions ORDER BY created_at DESC LIMIT ? OFFSET ?`, [limit, offset])
    const countRes = db.exec(`SELECT COUNT(*) as c FROM transactions`)
    const totalCount = countRes.length ? (countRes[0].values[0][0] as number) : 0
    if (!res.length) return { data: [], totalCount }
    const rows = mapRows<Transaction>(res[0])
    if (!rows.length) return { data: [], totalCount }
    const ids = rows.map(r => r.id)
    const placeholders = ids.map(() => '?').join(',')
    const itemsRes = db.exec(`SELECT * FROM transaction_items WHERE transaction_id IN (${placeholders}) ORDER BY created_at DESC`, ids)
    const items = itemsRes.length ? mapRows<TransactionItem>(itemsRes[0]) : []
    const map: Record<string, TransactionItem[]> = {}
    for (const it of items) {
      if (!map[it.transaction_id]) map[it.transaction_id] = []
      map[it.transaction_id].push(it)
    }
    const data = rows.map(r => ({ ...r, items: map[r.id] || [] }))
    return { data, totalCount }
  },
  getSalesReport: async (startISO?: string, endISO?: string): Promise<{ transactions: Transaction[]; totalRevenue: number; totalProfit: number; totalItems: number; averageTransaction: number }> => {
    await init()
    let q = `SELECT * FROM transactions`
    const params: unknown[] = []
    if (startISO || endISO) {
      q += ` WHERE 1=1`
      if (startISO) {
        q += ` AND created_at >= ?`
        params.push(startISO)
      }
      if (endISO) {
        q += ` AND created_at <= ?`
        params.push(endISO)
      }
    }
    q += ` ORDER BY created_at DESC`
    const res = db.exec(q, params)
    const transactions = res.length ? mapRows<Transaction>(res[0]) : []
    let q2 = `SELECT profit, quantity FROM transaction_items`
    const p2: unknown[] = []
    if (startISO || endISO) {
      q2 += ` WHERE 1=1`
      if (startISO) {
        q2 += ` AND created_at >= ?`
        p2.push(startISO)
      }
      if (endISO) {
        q2 += ` AND created_at <= ?`
        p2.push(endISO)
      }
    }
    const res2 = db.exec(q2, p2)
    const items = res2.length ? mapRows<{ profit: number; quantity: number }>(res2[0]) : []
    const totalRevenue = transactions.reduce((s, t) => s + t.total_amount, 0)
    const totalProfit = items.reduce((s, it) => s + (it.profit || 0), 0)
    const totalItems = items.reduce((s, it) => s + (it.quantity || 0), 0)
    const averageTransaction = transactions.length ? totalRevenue / transactions.length : 0
    return { transactions, totalRevenue, totalProfit, totalItems, averageTransaction }
  },
  getPurchaseReport: async (startISO?: string, endISO?: string): Promise<{ purchases: StockPurchase[]; totalCost: number; totalQuantity: number; uniqueProducts: number; averageCostPerUnit: number }> => {
    await init()
    let q = `SELECT * FROM stock_purchases`
    const params: unknown[] = []
    if (startISO || endISO) {
      q += ` WHERE 1=1`
      if (startISO) {
        q += ` AND created_at >= ?`
        params.push(startISO)
      }
      if (endISO) {
        q += ` AND created_at <= ?`
        params.push(endISO)
      }
    }
    q += ` ORDER BY created_at DESC`
    const res = db.exec(q, params)
    const purchases = res.length ? mapRows<StockPurchase>(res[0]) : []
    const totalCost = purchases.reduce((s, p) => s + p.total_cost, 0)
    const totalQuantity = purchases.reduce((s, p) => s + p.quantity, 0)
    const uniqueProducts = new Set(purchases.map(p => p.product_id)).size
    const averageCostPerUnit = totalQuantity > 0 ? totalCost / totalQuantity : 0
    return { purchases, totalCost, totalQuantity, uniqueProducts, averageCostPerUnit }
  }
}

