"use client"

import { useEffect, useMemo, useState } from "react"
import { Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

type ProfileCustomer = {
  id: string
  name: string
  email: string | null
  phone: string | null
  account_id: string | null
  start_date: string
  end_date: string
  price: number
  status: "active" | "expired" | "cancelled"
}

type ProfileAccount = {
  id: string
  name: string
  platform: string
  account_type?: string | null
  max_slots: number
  actual_subscription_cost?: number | null
}

type RenewalRow = {
  id: string
  created_at: string
  price: number | null
  customer_id: string
  account_id: string | null
  old_end_date: string | null
}

type Person = {
  key: string
  name: string
  phone: string
  email: string
  since: string
  rows: ProfileCustomer[]
  searchText: string
  lastActivity: string
}

type Payment = {
  id: string
  date: string
  kind: "new" | "renewal"
  product: string
  paid: number
  cost: number | null
}

const CUSTOMER_EMAIL_LABEL = "على إيميل العميل"
const money = (value: number) => `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} ج.م`
const pad = (n: number) => String(n).padStart(2, "0")
const localDay = (iso: string) => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Normalize an Egyptian phone number so the same person matches across formats (last 10 digits). */
export function phoneKey(phone: string | null | undefined) {
  const digits = (phone ?? "").replace(/\D/g, "")
  return digits.length >= 9 ? digits.slice(-10) : ""
}
const emailKey = (email: string | null | undefined) => {
  const value = (email ?? "").trim().toLowerCase()
  return value.includes("@") ? value : ""
}

/** One person per phone; rows sharing a phone or an email are merged (union-find). */
export function groupPeople(customers: ProfileCustomer[]): Person[] {
  const parent = customers.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }
  const byPhone = new Map<string, number>()
  const byEmail = new Map<string, number>()
  customers.forEach((customer, i) => {
    const p = phoneKey(customer.phone)
    if (p) byPhone.has(p) ? union(i, byPhone.get(p)!) : byPhone.set(p, i)
    const e = emailKey(customer.email)
    if (e) byEmail.has(e) ? union(i, byEmail.get(e)!) : byEmail.set(e, i)
  })

  const groups = new Map<number, ProfileCustomer[]>()
  customers.forEach((customer, i) => {
    const root = find(i)
    groups.set(root, [...(groups.get(root) ?? []), customer])
  })

  return Array.from(groups.values()).map((rows) => {
    const sorted = [...rows].sort((a, b) => b.start_date.localeCompare(a.start_date))
    const latest = sorted[0]
    const phone = sorted.find((r) => r.phone?.trim())?.phone?.trim() ?? ""
    const email = sorted.find((r) => r.email?.trim())?.email?.trim() ?? ""
    const since = rows.reduce((min, r) => (r.start_date < min ? r.start_date : min), rows[0].start_date).slice(0, 10)
    const searchText = [
      ...rows.map((r) => `${r.name} ${r.email ?? ""}`),
      ...rows.map((r) => (r.phone ?? "").replace(/\D/g, "")),
    ]
      .join(" ")
      .toLocaleLowerCase()
    return {
      key: phoneKey(phone) || emailKey(email) || latest.id,
      name: latest.name,
      phone,
      email,
      since,
      rows: sorted,
      searchText,
      lastActivity: latest.start_date,
    }
  })
}

type Props = {
  accounts: ProfileAccount[]
  supabase: any
  /** Amounts, cost and profit are only shown to super admins. */
  showMoney: boolean
  onRenew: (customer: any) => void
  /** Bumped after every save so the open profile is read again. */
  dataVersion?: number
}

export function CustomerProfile({ accounts, supabase, showMoney, onRenew, dataVersion = 0 }: Props) {
  const [query, setQuery] = useState("")
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  // Subscriptions found by the database search (customer_search, scripts/017) and the text used to find the open profile
  const [found, setFound] = useState<ProfileCustomer[]>([])
  const [searching, setSearching] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [selectedQuery, setSelectedQuery] = useState("")
  const [renewals, setRenewals] = useState<RenewalRow[]>([])
  const [renewalsError, setRenewalsError] = useState(false)

  const people = useMemo(() => groupPeople(found), [found])
  const accountById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])

  const trimmed = query.trim().toLocaleLowerCase()
  const digits = trimmed.replace(/\D/g, "")

  // Search inside the database; re-run (for the open profile) after every save
  const searchText = trimmed.length >= 2 ? trimmed : selectedKey ? selectedQuery : ""
  useEffect(() => {
    if (searchText.length < 2) {
      if (!selectedKey) setFound([])
      return
    }
    let cancelled = false
    const timer = setTimeout(async () => {
      setSearching(true)
      const { data, error } = await supabase.rpc("customer_search", { p_query: searchText })
      if (cancelled) return
      setSearching(false)
      if (error || !data) {
        console.error("customer_search failed:", error)
        setSearchFailed(true)
      } else {
        setSearchFailed(false)
        setFound(data)
      }
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [searchText, dataVersion, supabase]) // eslint-disable-line react-hooks/exhaustive-deps
  const results = useMemo(() => {
    if (trimmed.length < 2) return []
    return people
      .filter((person) => person.searchText.includes(trimmed) || (digits.length >= 3 && person.searchText.includes(digits)))
      .sort((a, b) => {
        const aStarts = a.name.toLocaleLowerCase().startsWith(trimmed) || phoneKey(a.phone).startsWith(digits) ? 0 : 1
        const bStarts = b.name.toLocaleLowerCase().startsWith(trimmed) || phoneKey(b.phone).startsWith(digits) ? 0 : 1
        return aStarts - bStarts || b.lastActivity.localeCompare(a.lastActivity)
      })
      .slice(0, 10)
  }, [people, trimmed, digits])

  // Keep the open profile on screen while a new search replaces the results
  const livePerson = selectedKey ? people.find((p) => p.key === selectedKey) ?? null : null
  const [snapshot, setSnapshot] = useState<Person | null>(null)
  useEffect(() => {
    if (livePerson) setSnapshot(livePerson)
  }, [livePerson])
  const person = livePerson ?? (selectedKey ? snapshot : null)
  const rowIds = person ? person.rows.map((r) => r.id).join(",") : ""

  // Load this person's renewals (reloads when the customers list refreshes, e.g. after renewing)
  useEffect(() => {
    if (!person) {
      setRenewals([])
      return
    }
    let cancelled = false
    ;(async () => {
      try {
        const { data, error } = await supabase
          .from("renewals")
          .select("id, created_at, price, customer_id, account_id, old_end_date")
          .in("customer_id", person.rows.map((r) => r.id))
          .order("created_at", { ascending: false })
        if (error) throw error
        if (!cancelled) {
          setRenewals(data ?? [])
          setRenewalsError(false)
        }
      } catch (error) {
        console.error("Error loading customer renewals:", error)
        if (!cancelled) setRenewalsError(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [rowIds, dataVersion, supabase]) // eslint-disable-line react-hooks/exhaustive-deps

  const today = localDay(new Date().toISOString())
  const describe = (accountId: string | null, customer: ProfileCustomer) => {
    const account = accountId ? accountById.get(accountId) : undefined
    const product = account?.account_type?.trim() || account?.platform?.trim() || "غير محدد"
    const onCustomerEmail = !account || account.max_slots === 1 || product.includes("خاص") || !account.name.includes("@")
    const cost =
      account?.actual_subscription_cost != null && account.max_slots > 0
        ? Number(account.actual_subscription_cost) / account.max_slots
        : null
    return {
      product,
      accountDisplay: onCustomerEmail ? customer.email || CUSTOMER_EMAIL_LABEL : account!.name,
      cost,
    }
  }

  const payments: Payment[] = useMemo(() => {
    if (!person) return []
    const byId = new Map(person.rows.map((r) => [r.id, r]))
    const list: Payment[] = person.rows.map((row) => {
      const info = describe(row.account_id, row)
      return { id: `n-${row.id}`, date: row.start_date.slice(0, 10), kind: "new", product: info.product, paid: Number(row.price) || 0, cost: info.cost }
    })
    for (const renewal of renewals) {
      const row = byId.get(renewal.customer_id)
      if (!row) continue
      const info = describe(renewal.account_id ?? row.account_id, row)
      list.push({ id: `r-${renewal.id}`, date: localDay(renewal.created_at), kind: "renewal", product: info.product, paid: Number(renewal.price) || 0, cost: info.cost })
    }
    return list.sort((a, b) => b.date.localeCompare(a.date))
  }, [person, renewals, accountById]) // eslint-disable-line react-hooks/exhaustive-deps

  const totalPaid = payments.reduce((sum, p) => sum + p.paid, 0)
  const withCost = payments.filter((p) => p.cost != null)
  const totalProfit = withCost.reduce((sum, p) => sum + (p.paid - (p.cost as number)), 0)
  const missingCost = payments.length - withCost.length

  // Current period of a subscription starts when its latest renewal began (renewals keep the original start date)
  const periodStart = (row: ProfileCustomer) => {
    const latest = renewals.filter((r) => r.customer_id === row.id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
    return (latest?.old_end_date ?? row.start_date).slice(0, 10)
  }

  const statusOf = (row: ProfileCustomer) =>
    row.status === "cancelled" ? "ملغي" : row.status === "active" && row.end_date.slice(0, 10) >= today ? "شغال" : "منتهي"
  const activeCount = person ? person.rows.filter((r) => statusOf(r) === "شغال").length : 0

  return (
    <section className="flex flex-col gap-5" aria-labelledby="customer-profile-heading">
      <h2 id="customer-profile-heading" className="text-xl font-bold sm:text-2xl">ملف العميل</h2>

      <div className="flex flex-col gap-2">
        <div className="relative max-w-xl">
          <Search className="pointer-events-none absolute right-3 top-3 size-4 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="ابحث عن العميل"
            placeholder="ابحث عن العميل (الاسم أو التليفون أو الإيميل) — مثلاً: 0101 أو أحمد"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="pr-9"
          />
        </div>

        {trimmed.length >= 2 && (
          <div className="max-w-xl overflow-hidden rounded-lg border" role="listbox" aria-label="نتائج البحث">
            {results.map((result) => (
              <button
                key={result.key}
                type="button"
                role="option"
                aria-selected={result.key === selectedKey}
                onClick={() => {
                  setSelectedKey(result.key)
                  setSelectedQuery(result.phone || result.email || result.name)
                  setQuery("")
                }}
                className="block w-full border-b p-3 text-right last:border-b-0 hover:bg-muted"
              >
                <span className="block text-sm font-medium">{result.name}</span>
                <span className="block text-xs text-muted-foreground" dir="ltr">
                  {[result.phone, result.email].filter(Boolean).join(" · ") || "—"} · {result.rows.length} اشتراك
                </span>
              </button>
            ))}
            {results.length === 0 && (
              <div className="p-4 text-center text-sm text-muted-foreground">
                {searchFailed ? "تعذر البحث؛ نفّذ سكربت 017 في قاعدة البيانات" : searching ? "جارٍ البحث..." : "لا يوجد عميل مطابق"}
              </div>
            )}
          </div>
        )}
        {trimmed.length >= 2 && results.length === 10 && (
          <p className="text-xs text-muted-foreground">تظهر أول 10 نتائج فقط. اكتب أكثر لتضييق البحث.</p>
        )}
      </div>

      {!person && trimmed.length < 2 && <p className="text-sm text-muted-foreground">ابحث عن عميل لعرض ملفه واشتراكاته ودفعاته.</p>}

      {person && (
        <div className="flex flex-col gap-6">
          <div>
            <h3 className="text-lg font-bold">{person.name}</h3>
            <p className="text-sm text-muted-foreground" dir="ltr">{[person.phone, person.email].filter(Boolean).join(" · ") || "—"}</p>
            <p className="text-sm text-muted-foreground">عميل من {person.since}</p>
          </div>

          <div className={`grid gap-3 ${showMoney ? "sm:grid-cols-4" : "sm:grid-cols-2"}`}>
            {showMoney && <Stat label="إجمالي المدفوع" value={money(totalPaid)} />}
            {showMoney && <Stat label="إجمالي الربح" value={money(totalProfit)} note={missingCost > 0 ? `${missingCost} دفعة بلا تكلفة محسوبة` : undefined} />}
            <Stat label="عدد الدفعات" value={payments.length} />
            <Stat label="اشتراكات شغالة" value={activeCount} />
          </div>

          <div>
            <h3 className="mb-2 font-semibold">الاشتراكات</h3>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    {["المنتج", "الحساب / الإيميل", "من", "إلى", "الحالة", "إجراء"].map((head) => (
                      <th key={head} className="whitespace-nowrap px-3 py-2 text-right font-medium">{head}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...person.rows]
                    .sort((a, b) => Number(statusOf(b) === "شغال") - Number(statusOf(a) === "شغال") || b.end_date.localeCompare(a.end_date))
                    .map((row) => {
                      const info = describe(row.account_id, row)
                      const status = statusOf(row)
                      return (
                        <tr key={row.id} className="border-t">
                          <td className="whitespace-nowrap px-3 py-2 font-medium">{info.product}</td>
                          <td className="whitespace-nowrap px-3 py-2" dir="ltr">{info.accountDisplay}</td>
                          <td className="whitespace-nowrap px-3 py-2">{periodStart(row)}</td>
                          <td className="whitespace-nowrap px-3 py-2">{row.end_date.slice(0, 10)}</td>
                          <td className="px-3 py-2">
                            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${status === "شغال" ? "bg-green-100 text-green-700" : status === "ملغي" ? "bg-slate-200 text-slate-600" : "bg-red-100 text-red-700"}`}>{status}</span>
                          </td>
                          <td className="px-3 py-2">
                            <Button size="sm" variant="outline" onClick={() => onRenew(row)}>تجديد</Button>
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h3 className="mb-2 font-semibold">كل الدفعات</h3>
            {renewalsError && <p className="mb-2 text-sm text-red-600" role="alert">تعذر تحميل التجديدات، وقد تكون الدفعات ناقصة.</p>}
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    {["التاريخ", "المنتج", "النوع", ...(showMoney ? ["المدفوع", "التكلفة", "الربح"] : [])].map((head) => (
                      <th key={head} className="whitespace-nowrap px-3 py-2 text-right font-medium">{head}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {payments.map((payment) => (
                    <tr key={payment.id} className="border-t">
                      <td className="whitespace-nowrap px-3 py-2">{payment.date}</td>
                      <td className="whitespace-nowrap px-3 py-2">{payment.product}</td>
                      <td className="px-3 py-2">{payment.kind === "new" ? "جديد" : "تجديد"}</td>
                      {showMoney && <td className="whitespace-nowrap px-3 py-2">{money(payment.paid)}</td>}
                      {showMoney && <td className="whitespace-nowrap px-3 py-2">{payment.cost == null ? "—" : money(payment.cost)}</td>}
                      {showMoney && (
                        <td className={`whitespace-nowrap px-3 py-2 font-semibold ${payment.cost == null ? "" : payment.paid - payment.cost >= 0 ? "text-green-700" : "text-red-600"}`}>
                          {payment.cost == null ? "—" : money(payment.paid - payment.cost)}
                        </td>
                      )}
                    </tr>
                  ))}
                  {payments.length === 0 && (
                    <tr><td colSpan={showMoney ? 6 : 3} className="h-16 text-center text-muted-foreground">لا توجد دفعات</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return (
    <div className="rounded-lg border bg-background p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold">{value}</p>
      {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
    </div>
  )
}
