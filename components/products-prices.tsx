"use client"

import { useMemo, useState } from "react"
import { ChevronLeft, ChevronRight, Search } from "lucide-react"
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

type Draft = { account_type: string; price: string; cost: string; seats: string }

const PAGE_SIZE = 25

const periodDays: Record<NonNullable<ProductAccount["subscription_period"]>, number> = {
  monthly: 30,
  quarterly: 90,
  yearly: 365,
}

const money = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? "—" : `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} ج.م`

const toDraft = (account: ProductAccount): Draft => ({
  account_type: account.account_type ?? "",
  price: account.price == null ? "" : String(account.price),
  cost: account.actual_subscription_cost == null ? "" : String(account.actual_subscription_cost),
  seats: String(account.max_slots ?? 1),
})

const parseNumber = (value: string) => (value.trim() === "" ? null : Number(value))

type Props = {
  accounts: ProductAccount[]
  supabase: any
  onSaved: () => Promise<void> | void
}

/** "Products & prices": every account is a product. Type, sale price, account cost and seats are editable. */
export function ProductsPrices({ accounts, supabase, onSaved }: Props) {
  const [search, setSearch] = useState("")
  const [typeFilter, setTypeFilter] = useState("all")
  const [page, setPage] = useState(1)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [extraTypes, setExtraTypes] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null)

  const typeOptions = useMemo(
    () => collectAccountTypes([...accounts.map((a) => a.account_type), ...Object.values(drafts).map((d) => d.account_type)], extraTypes),
    [accounts, drafts, extraTypes],
  )

  const today = new Date()
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`

  const normalizedSearch = search.trim().toLocaleLowerCase()
  const filtered = accounts.filter((account) => {
    const type = (drafts[account.id]?.account_type ?? account.account_type ?? "").trim()
    if (typeFilter === "none" ? type !== "" : typeFilter !== "all" && type !== typeFilter) return false
    return `${account.name} ${account.platform} ${type}`.toLocaleLowerCase().includes(normalizedSearch)
  })
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)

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
        setMessage({ kind: "error", text: `عدد المقاعد يجب أن يكون رقمًا صحيحًا لا يقل عن 1 (الحساب: ${account.name})` })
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

  return (
    <section className="flex flex-col gap-5" aria-labelledby="products-prices-heading">
      <div className="flex flex-col gap-1">
        <h2 id="products-prices-heading" className="text-xl font-bold sm:text-2xl">المنتجات والأسعار</h2>
        <p className="text-sm text-muted-foreground">
          المنتجات هي الحسابات. تكلفة الاشتراك = تكلفة الحساب ÷ المقاعد، وربح الاشتراك = سعر البيع − تكلفة الاشتراك.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute right-3 top-3 size-4 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="بحث في المنتجات والحسابات"
            placeholder="بحث باسم الحساب أو المنصة أو النوع..."
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(1)
            }}
            className="pr-9"
          />
        </div>
        <select
          aria-label="تصفية حسب النوع"
          value={typeFilter}
          onChange={(event) => {
            setTypeFilter(event.target.value)
            setPage(1)
          }}
          className="h-9 rounded-md border bg-background px-2 text-sm"
        >
          <option value="all">كل الأنواع</option>
          <option value="none">بدون نوع</option>
          {typeOptions.map((type) => (
            <option key={type} value={type}>{type}</option>
          ))}
        </select>
        <span className="text-sm text-muted-foreground">{filtered.length} حساب</span>
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/50">
              {["المنتج", "النوع", "سعر البيع", "تكلفة الحساب", "المقاعد", "المدة (يوم)", "تكلفة الاشتراك", "ربح الاشتراك", "نسبة الربح", "الحالة"].map((head) => (
                <TableHead key={head} className="whitespace-nowrap text-right">{head}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageRows.map((account) => {
              const draft = drafts[account.id] ?? toDraft(account)
              const price = parseNumber(draft.price)
              const cost = parseNumber(draft.cost)
              const seats = Number(draft.seats)
              const perSubscription = cost != null && Number.isFinite(cost) && seats > 0 ? cost / seats : null
              const profit = perSubscription != null && price != null && Number.isFinite(price) ? price - perSubscription : null
              const margin = profit != null && price != null && price > 0 ? (profit / price) * 100 : null
              const expired = Boolean(account.expiry_date && account.expiry_date.slice(0, 10) < todayKey)
              const changed = dirtyIds.includes(account.id)

              return (
                <TableRow key={account.id} className={changed ? "bg-amber-50/60" : undefined}>
                  <TableCell className="whitespace-nowrap font-medium">
                    {account.name} <span className="text-muted-foreground">· {account.platform}</span>
                  </TableCell>
                  <TableCell className="min-w-44">
                    <AccountTypeCombobox
                      value={draft.account_type}
                      options={typeOptions}
                      onChange={(value) => setField(account, { account_type: value })}
                      onAddOption={(value) => setExtraTypes((prev) => [...prev, value])}
                      placeholder="اختر النوع"
                    />
                  </TableCell>
                  <TableCell>
                    <input type="number" min={0} step="0.01" aria-label="سعر البيع" className={numberInput} value={draft.price} onChange={(event) => setField(account, { price: event.target.value })} />
                  </TableCell>
                  <TableCell>
                    <input type="number" min={0} step="0.01" aria-label="تكلفة الحساب" className={numberInput} value={draft.cost} onChange={(event) => setField(account, { cost: event.target.value })} />
                  </TableCell>
                  <TableCell>
                    <input type="number" min={1} step="1" aria-label="المقاعد" className={`${numberInput} w-20`} value={draft.seats} onChange={(event) => setField(account, { seats: event.target.value })} />
                  </TableCell>
                  <TableCell>{account.subscription_period ? periodDays[account.subscription_period] : "—"}</TableCell>
                  <TableCell className="whitespace-nowrap">{money(perSubscription)}</TableCell>
                  <TableCell className={`whitespace-nowrap font-bold ${profit == null ? "" : profit >= 0 ? "text-green-700" : "text-red-600"}`}>{money(profit)}</TableCell>
                  <TableCell className="whitespace-nowrap">{margin == null ? "—" : `${margin.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {account.expiry_date ? (
                      <span className={`rounded-full px-3 py-1 text-xs font-medium ${expired ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"}`}>{expired ? "منتهي" : "نشط"}</span>
                    ) : (
                      <span className="text-muted-foreground">غير محدد</span>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
            {pageRows.length === 0 && (
              <TableRow>
                <TableCell colSpan={10} className="h-24 text-center text-muted-foreground">
                  {accounts.length === 0 ? "لا توجد حسابات مسجلة" : "لا توجد حسابات مطابقة"}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button variant="outline" size="icon" aria-label="الصفحة التالية" onClick={() => setPage(currentPage + 1)} disabled={currentPage === totalPages}>
            <ChevronRight className="size-4" />
          </Button>
          <span className="mx-2 text-sm font-medium">صفحة {currentPage} من {totalPages}</span>
          <Button variant="outline" size="icon" aria-label="الصفحة السابقة" onClick={() => setPage(currentPage - 1)} disabled={currentPage === 1}>
            <ChevronLeft className="size-4" />
          </Button>
        </div>
      )}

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
