"use client"

import { Fragment, useMemo, useState } from "react"
import { ChevronDown, ChevronLeft, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { AccountTypeCombobox, collectAccountTypes } from "@/components/account-type-combobox"

export type ProductAccount = {
  id: string
  name: string
  platform: string
  price: number | null
  account_type?: string | null
  actual_subscription_cost?: number | null
  max_slots: number
  subscription_period: "monthly" | "quarterly" | "yearly" | null
  expiry_date: string | null
}

type SubscriberRow = { account_id: string | null; status: "active" | "expired" | "cancelled" }

type Draft = { account_type: string; price: string; cost: string; seats: string }

const NO_TYPE = "بلا نوع"
const ROWS_STEP = 25

const periodDays: Record<NonNullable<ProductAccount["subscription_period"]>, number> = {
  monthly: 30,
  quarterly: 90,
  yearly: 365,
}

const money = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? "—" : `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} ج.م`
const percent = (value: number | null) => (value == null ? "—" : `${value.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`)

const toDraft = (account: ProductAccount): Draft => ({
  account_type: account.account_type ?? "",
  price: account.price == null ? "" : String(account.price),
  cost: account.actual_subscription_cost == null ? "" : String(account.actual_subscription_cost),
  seats: String(account.max_slots ?? 1),
})

const parseNumber = (value: string) => (value.trim() === "" ? null : Number(value))
const average = (values: number[]) => (values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length)

type Metrics = {
  price: number | null
  cost: number | null // account cost
  perSubscription: number | null
  profit: number | null
  margin: number | null
}

/** Sale price, account cost, cost per subscription, profit and margin for one set of values. */
function metricsOf(price: number | null, cost: number | null, seats: number): Metrics {
  const validPrice = price != null && Number.isFinite(price) ? price : null
  const validCost = cost != null && Number.isFinite(cost) ? cost : null
  const perSubscription = validCost != null && seats > 0 ? validCost / seats : null
  const profit = perSubscription != null && validPrice != null ? validPrice - perSubscription : null
  const margin = profit != null && validPrice != null && validPrice > 0 ? (profit / validPrice) * 100 : null
  return { price: validPrice, cost: validCost, perSubscription, profit, margin }
}

type Props = {
  accounts: ProductAccount[]
  /** Used to count the real subscribers (active) of each account. */
  customers: SubscriberRow[]
  supabase: any
  onSaved: () => Promise<void> | void
}

/** "Products & prices": products are the accounts, grouped by account type. Click a type to see its accounts. */
export function ProductsPrices({ accounts, customers, supabase, onSaved }: Props) {
  const [search, setSearch] = useState("")
  const [typeFilter, setTypeFilter] = useState("all")
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [visible, setVisible] = useState<Record<string, number>>({})
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [extraTypes, setExtraTypes] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null)

  const typeOptions = useMemo(
    () => collectAccountTypes([...accounts.map((a) => a.account_type), ...Object.values(drafts).map((d) => d.account_type)], extraTypes),
    [accounts, drafts, extraTypes],
  )

  // Real subscribers per account (active subscriptions)
  const subscribers = useMemo(() => {
    const map = new Map<string, number>()
    for (const customer of customers) {
      if (customer.account_id && customer.status === "active") map.set(customer.account_id, (map.get(customer.account_id) ?? 0) + 1)
    }
    return map
  }, [customers])

  const today = new Date()
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
  const isExpired = (account: ProductAccount) => Boolean(account.expiry_date && account.expiry_date.slice(0, 10) < todayKey)

  const normalizedSearch = search.trim().toLocaleLowerCase()
  const searching = normalizedSearch !== ""
  const draftOf = (account: ProductAccount) => drafts[account.id] ?? toDraft(account)

  // Group by the saved type; accounts without a type go to "بلا نوع"
  const groups = useMemo(() => {
    const map = new Map<string, ProductAccount[]>()
    for (const account of accounts) {
      const type = (account.account_type ?? "").trim() || NO_TYPE
      if (typeFilter !== "all" && type !== typeFilter) continue
      if (searching && !`${account.name} ${account.platform} ${type}`.toLocaleLowerCase().includes(normalizedSearch)) continue
      map.set(type, [...(map.get(type) ?? []), account])
    }
    return Array.from(map.entries())
      .map(([type, list]) => ({ type, accounts: list }))
      .sort((a, b) => Number(a.type === NO_TYPE) - Number(b.type === NO_TYPE) || b.accounts.length - a.accounts.length || a.type.localeCompare(b.type, "ar"))
  }, [accounts, typeFilter, searching, normalizedSearch])

  const dirtyIds = Object.keys(drafts).filter((id) => {
    const account = accounts.find((a) => a.id === id)
    if (!account) return false
    const original = toDraft(account)
    const draft = drafts[id]
    return (Object.keys(original) as Array<keyof Draft>).some((key) => original[key].trim() !== draft[key].trim())
  })

  const setField = (account: ProductAccount, patch: Partial<Draft>) => {
    setMessage(null)
    setDrafts((prev) => ({ ...prev, [account.id]: { ...(prev[account.id] ?? toDraft(account)), ...patch } }))
  }

  const toggle = (type: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      next.has(type) ? next.delete(type) : next.add(type)
      return next
    })

  const cancel = () => {
    setDrafts({})
    setMessage(null)
  }

  const save = async () => {
    const updates: Array<{ id: string; values: Record<string, unknown> }> = []
    for (const id of dirtyIds) {
      const account = accounts.find((a) => a.id === id)!
      const draft = drafts[id]
      const price = parseNumber(draft.price)
      const cost = parseNumber(draft.cost)
      const seats = Number(draft.seats)
      if ((price != null && (!Number.isFinite(price) || price < 0)) || (cost != null && (!Number.isFinite(cost) || cost < 0))) {
        setMessage({ kind: "error", text: `الأسعار يجب أن تكون أرقامًا لا تقل عن صفر (الحساب: ${account.name})` })
        return
      }
      if (!Number.isInteger(seats) || seats < 1) {
        setMessage({ kind: "error", text: `سعة المقاعد يجب أن تكون رقمًا صحيحًا لا يقل عن 1 (الحساب: ${account.name})` })
        return
      }
      updates.push({
        id,
        values: {
          account_type: draft.account_type.trim() || null,
          price: price ?? 0,
          actual_subscription_cost: cost,
          max_slots: seats,
        },
      })
    }

    setSaving(true)
    setMessage(null)
    try {
      const failed: string[] = []
      for (let index = 0; index < updates.length; index += 10) {
        const results = await Promise.all(
          updates.slice(index, index + 10).map(async ({ id, values }) => {
            const { error } = await supabase.from("accounts").update(values).eq("id", id)
            return error ? id : null
          }),
        )
        failed.push(...results.filter((id): id is string => id !== null))
      }
      if (failed.length > 0) {
        // Keep only the drafts that failed so the user can retry them
        setDrafts((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => failed.includes(id))))
        setMessage({ kind: "error", text: `تعذّر حفظ ${failed.length} من ${updates.length} حساب. حاول مرة أخرى.` })
      } else {
        setDrafts({})
        setMessage({ kind: "ok", text: `تم حفظ ${updates.length} حساب` })
      }
      await onSaved()
    } catch (error) {
      console.error("Error saving prices:", error)
      setMessage({ kind: "error", text: "حدث خطأ أثناء حفظ الأسعار" })
    } finally {
      setSaving(false)
    }
  }

  const numberInput = "h-9 w-24 rounded-md border bg-background px-2 text-center text-sm"
  const totalAccounts = groups.reduce((sum, group) => sum + group.accounts.length, 0)

  return (
    <section className="flex flex-col gap-5" aria-labelledby="products-prices-heading">
      <div className="flex flex-col gap-1">
        <h2 id="products-prices-heading" className="text-xl font-bold sm:text-2xl">المنتجات والأسعار</h2>
        <p className="text-sm text-muted-foreground">
          مقسّمة حسب نوع الحساب. اضغط على النوع لعرض حساباته. تكلفة الاشتراك = تكلفة الحساب ÷ المقاعد، وربح الاشتراك = سعر البيع − تكلفة الاشتراك.
          في صف النوع تُعرض المتوسطات، والمقاعد = المشتركون الفعليون ÷ السعة.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute right-3 top-3 size-4 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="بحث في المنتجات والحسابات"
            placeholder="بحث باسم الحساب أو المنصة أو النوع..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="pr-9"
          />
        </div>
        <select
          aria-label="تصفية حسب النوع"
          value={typeFilter}
          onChange={(event) => setTypeFilter(event.target.value)}
          className="h-9 rounded-md border bg-background px-2 text-sm"
        >
          <option value="all">كل الأنواع</option>
          <option value={NO_TYPE}>{NO_TYPE}</option>
          {typeOptions.map((type) => (
            <option key={type} value={type}>{type}</option>
          ))}
        </select>
        <span className="text-sm text-muted-foreground">{groups.length} نوع · {totalAccounts} حساب</span>
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/50">
              {["المنتج", "سعر البيع", "تكلفة الحساب", "المقاعد", "المدة (يوم)", "تكلفة الاشتراك", "ربح الاشتراك", "نسبة الربح", "الحالة"].map((head) => (
                <TableHead key={head} className="whitespace-nowrap text-right">{head}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.map(({ type, accounts: list }) => {
              const rows = list.map((account) => {
                const draft = draftOf(account)
                const seats = Number(draft.seats)
                return { account, draft, seats, metrics: metricsOf(parseNumber(draft.price), parseNumber(draft.cost), seats), used: subscribers.get(account.id) ?? 0 }
              })
              const usedTotal = rows.reduce((sum, row) => sum + row.used, 0)
              const capacityTotal = rows.reduce((sum, row) => sum + (Number.isFinite(row.seats) ? row.seats : 0), 0)
              const withProfit = rows.filter((row) => row.metrics.profit != null)
              const avgPrice = average(rows.map((row) => row.metrics.price).filter((v): v is number => v != null))
              const avgCost = average(rows.map((row) => row.metrics.cost).filter((v): v is number => v != null))
              const avgSub = average(rows.map((row) => row.metrics.perSubscription).filter((v): v is number => v != null))
              const avgProfit = average(withProfit.map((row) => row.metrics.profit as number))
              const avgMargin = (() => {
                const p = average(withProfit.map((row) => row.metrics.price as number))
                return avgProfit != null && p != null && p > 0 ? (avgProfit / p) * 100 : null
              })()
              const durations = list.map((a) => (a.subscription_period ? periodDays[a.subscription_period] : null)).filter((v): v is number => v != null)
              const commonDuration = durations.length
                ? Number(Object.entries(durations.reduce<Record<string, number>>((acc, d) => ({ ...acc, [d]: (acc[d] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1])[0][0])
                : null
              const expiredCount = list.filter(isExpired).length
              const isOpen = searching || open.has(type)
              const shown = visible[type] ?? ROWS_STEP

              return (
                <Fragment key={type}>
                  <TableRow className="cursor-pointer bg-slate-50 font-medium hover:bg-slate-100" onClick={() => toggle(type)} aria-expanded={isOpen}>
                    <TableCell className="whitespace-nowrap">
                      <span className="flex items-center gap-2">
                        {isOpen ? <ChevronDown className="size-4" aria-hidden="true" /> : <ChevronLeft className="size-4" aria-hidden="true" />}
                        {type}
                        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-normal">{list.length} حساب</span>
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{money(avgPrice)}</TableCell>
                    <TableCell className="whitespace-nowrap">{money(avgCost)}</TableCell>
                    <TableCell className="whitespace-nowrap" dir="ltr">{usedTotal}/{capacityTotal}</TableCell>
                    <TableCell>{commonDuration ?? "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">{money(avgSub)}</TableCell>
                    <TableCell className={`whitespace-nowrap font-bold ${avgProfit == null ? "" : avgProfit >= 0 ? "text-green-700" : "text-red-600"}`}>{money(avgProfit)}</TableCell>
                    <TableCell className="whitespace-nowrap">{percent(avgMargin)}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      <span className="rounded-full bg-green-100 px-2 py-0.5 text-green-700">{list.length - expiredCount} نشط</span>
                      {expiredCount > 0 && <span className="mr-1 rounded-full bg-red-100 px-2 py-0.5 text-red-700">{expiredCount} منتهي</span>}
                    </TableCell>
                  </TableRow>

                  {isOpen &&
                    rows.slice(0, shown).map(({ account, draft, metrics, used }) => {
                      const changed = dirtyIds.includes(account.id)
                      const full = used >= (Number(draft.seats) || 0)
                      return (
                        <TableRow key={account.id} className={changed ? "bg-amber-50/60" : undefined}>
                          <TableCell className="min-w-56 pr-8">
                            <div className="whitespace-nowrap font-medium">{account.name}</div>
                            <div className="mt-1 min-w-44">
                              <AccountTypeCombobox
                                value={draft.account_type}
                                options={typeOptions}
                                onChange={(value) => setField(account, { account_type: value })}
                                onAddOption={(value) => setExtraTypes((prev) => [...prev, value])}
                                placeholder={`${account.platform.trim() || "اختر النوع"}`}
                              />
                            </div>
                          </TableCell>
                          <TableCell>
                            <input type="number" min={0} step="0.01" aria-label="سعر البيع" className={numberInput} value={draft.price} onChange={(event) => setField(account, { price: event.target.value })} />
                          </TableCell>
                          <TableCell>
                            <input type="number" min={0} step="0.01" aria-label="تكلفة الحساب" className={numberInput} value={draft.cost} onChange={(event) => setField(account, { cost: event.target.value })} />
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1" dir="ltr">
                              <span className={`text-sm font-semibold ${full ? "text-red-600" : "text-green-700"}`} aria-label="المشتركون الفعليون">{used}</span>
                              <span className="text-muted-foreground">/</span>
                              <input type="number" min={1} step="1" aria-label="سعة المقاعد" className={`${numberInput} w-16`} value={draft.seats} onChange={(event) => setField(account, { seats: event.target.value })} />
                            </div>
                          </TableCell>
                          <TableCell>{account.subscription_period ? periodDays[account.subscription_period] : "—"}</TableCell>
                          <TableCell className="whitespace-nowrap">{money(metrics.perSubscription)}</TableCell>
                          <TableCell className={`whitespace-nowrap font-bold ${metrics.profit == null ? "" : metrics.profit >= 0 ? "text-green-700" : "text-red-600"}`}>{money(metrics.profit)}</TableCell>
                          <TableCell className="whitespace-nowrap">{percent(metrics.margin)}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            {account.expiry_date ? (
                              <span className={`rounded-full px-3 py-1 text-xs font-medium ${isExpired(account) ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"}`}>{isExpired(account) ? "منتهي" : "نشط"}</span>
                            ) : (
                              <span className="text-muted-foreground">غير محدد</span>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })}

                  {isOpen && rows.length > shown && (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center">
                        <Button variant="outline" size="sm" onClick={() => setVisible((prev) => ({ ...prev, [type]: shown + ROWS_STEP }))}>
                          عرض المزيد ({rows.length - shown} حساب متبقٍ)
                        </Button>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              )
            })}
            {groups.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="h-24 text-center text-muted-foreground">
                  {accounts.length === 0 ? "لا توجد حسابات مسجلة" : "لا توجد حسابات مطابقة"}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <div className="sticky bottom-0 flex flex-col gap-3 rounded-lg border bg-background p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-2">
          <Button onClick={save} disabled={dirtyIds.length === 0 || saving} className="bg-emerald-700 hover:bg-emerald-800">
            {saving ? "جارٍ الحفظ..." : "حفظ الأسعار"}
          </Button>
          <Button variant="outline" onClick={cancel} disabled={dirtyIds.length === 0 || saving}>إلغاء التعديلات</Button>
        </div>
        <p role="status" className={`text-sm font-medium ${message?.kind === "error" ? "text-red-600" : "text-slate-700"}`}>
          {message?.text ?? (dirtyIds.length > 0 ? `${dirtyIds.length} حساب به تعديلات غير محفوظة` : "كل الأسعار محفوظة")}
        </p>
      </div>
    </section>
  )
}
