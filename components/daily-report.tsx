"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Copy, Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

type ReportCustomer = {
  id: string
  name: string
  email: string | null
  phone: string | null
  account_id: string | null
  start_date: string
  price: number
}

type ReportAccount = {
  id: string
  name: string
  platform: string
  account_type?: string | null
  max_slots: number
}

type RenewalRow = { id: string; created_at: string; price: number | null; customer_id: string; account_id: string | null }

type Sale = {
  id: string
  day: string
  kind: "new" | "renewal"
  customerName: string
  phone: string
  product: string
  accountLabel: string // used for grouping
  accountDisplay: string // shown in the operations table
  paid: number
}

const CUSTOMER_EMAIL_LABEL = "على إيميل العميل"
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]

const pad = (n: number) => String(n).padStart(2, "0")
const dayKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const monthLabel = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`
const money = (value: number) => `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} ج.م`

const shiftDay = (key: string, delta: number) => {
  const date = new Date(`${key}T12:00:00`)
  date.setDate(date.getDate() + delta)
  return dayKey(date)
}

const monthRange = (key: string) => {
  const start = new Date(`${key}-01T00:00:00`)
  const end = new Date(start)
  end.setMonth(end.getMonth() + 1)
  return { from: start.toISOString(), to: end.toISOString() }
}

type Group = { product: string; created: number; renewed: number; accounts: Map<string, number> }

function groupSales(sales: Sale[]) {
  const map = new Map<string, Group>()
  for (const sale of sales) {
    const group = map.get(sale.product) ?? { product: sale.product, created: 0, renewed: 0, accounts: new Map() }
    if (sale.kind === "new") group.created++
    else group.renewed++
    group.accounts.set(sale.accountLabel, (group.accounts.get(sale.accountLabel) ?? 0) + 1)
    map.set(sale.product, group)
  }
  return Array.from(map.values()).sort((a, b) => b.created + b.renewed - (a.created + a.renewed) || a.product.localeCompare(b.product, "ar"))
}

const accountsText = (group: Group) =>
  Array.from(group.accounts.entries())
    .map(([label, count]) => `${label} (${count})`)
    .join(" · ")

function buildGroupText(title: string, sales: Sale[], showMoney: boolean) {
  const created = sales.filter((s) => s.kind === "new").length
  const lines = [title, `الإجمالي: ${sales.length} اشتراك (${created} جديد · ${sales.length - created} تجديد)`]
  for (const group of groupSales(sales)) {
    lines.push(`• ${group.product}: ${group.created + group.renewed} (${group.created} جديد · ${group.renewed} تجديد) — ${accountsText(group)}`)
  }
  if (showMoney) lines.push(`الإيراد: ${money(sales.reduce((sum, s) => sum + s.paid, 0))}`)
  return lines.join("\n")
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const area = document.createElement("textarea")
      area.value = text
      document.body.appendChild(area)
      area.select()
      document.execCommand("copy")
      area.remove()
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <Button type="button" variant="outline" size="sm" onClick={copy} className="gap-2">
      {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      {copied ? "تم النسخ" : label}
    </Button>
  )
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border bg-background p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold">{value}</p>
    </div>
  )
}

function ProductTable({ sales }: { sales: Sale[] }) {
  const groups = groupSales(sales)
  const created = sales.filter((s) => s.kind === "new").length
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50">
          <tr>
            {["المنتج", "جديد", "تجديد", "الإجمالي", "الحسابات"].map((head) => (
              <th key={head} className="whitespace-nowrap px-3 py-2 text-right font-medium">{head}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <tr key={group.product} className="border-t">
              <td className="whitespace-nowrap px-3 py-2 font-medium">{group.product}</td>
              <td className="px-3 py-2">{group.created}</td>
              <td className="px-3 py-2">{group.renewed}</td>
              <td className="px-3 py-2 font-semibold">{group.created + group.renewed}</td>
              <td className="px-3 py-2 text-muted-foreground">{accountsText(group)}</td>
            </tr>
          ))}
          {groups.length === 0 && (
            <tr><td colSpan={5} className="h-20 text-center text-muted-foreground">لا توجد اشتراكات في هذه الفترة</td></tr>
          )}
          {groups.length > 0 && (
            <tr className="border-t bg-muted/30 font-semibold">
              <td className="px-3 py-2">الإجمالي</td>
              <td className="px-3 py-2">{created}</td>
              <td className="px-3 py-2">{sales.length - created}</td>
              <td className="px-3 py-2">{sales.length}</td>
              <td />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

type Props = {
  accounts: ReportAccount[]
  supabase: any
  /** Amounts are only shown to super admins; profit is never shown here. */
  showMoney: boolean
  /** Bumped after every save so the report is read again. */
  dataVersion?: number
}

const nextMonthStart = (key: string) => {
  const year = Number(key.slice(0, 4))
  const month = Number(key.slice(5, 7))
  return month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01`
}

export function DailyReport({ accounts, supabase, showMoney, dataVersion = 0 }: Props) {
  const todayKey = dayKey(new Date())
  const [day, setDay] = useState(todayKey)
  const [month, setMonth] = useState(todayKey.slice(0, 7))
  const [renewals, setRenewals] = useState<Record<string, RenewalRow[]>>({})
  // Subscriptions that started in each shown month, and the customers behind renewals, read from the database per month
  const [monthCustomers, setMonthCustomers] = useState<Record<string, ReportCustomer[]>>({})
  const [renewalCustomers, setRenewalCustomers] = useState<Record<string, ReportCustomer>>({})
  const [errors, setErrors] = useState<Record<string, boolean>>({})
  const seenVersion = useRef(dataVersion)
  const loading = useRef(new Set<string>())
  const dailyRef = useRef<HTMLElement>(null)

  const dayMonth = day.slice(0, 7)

  // After a save, forget the cached months so the report is read again
  useEffect(() => {
    if (seenVersion.current === dataVersion) return
    seenVersion.current = dataVersion
    setRenewals({})
    setMonthCustomers({})
    setRenewalCustomers({})
    setErrors({})
  }, [dataVersion])

  // Load the months being shown (cached per month): renewals + subscriptions started in the month + customers of those renewals
  useEffect(() => {
    for (const key of new Set([dayMonth, month])) {
      if (!key || key.length !== 7 || renewals[key] || loading.current.has(key)) continue
      loading.current.add(key)
      ;(async () => {
        try {
          const { from, to } = monthRange(key)
          const rows: RenewalRow[] = []
          for (let start = 0; ; start += 1000) {
            const { data, error } = await supabase
              .from("renewals")
              .select("id, created_at, price, customer_id, account_id")
              .gte("created_at", from)
              .lt("created_at", to)
              .order("created_at", { ascending: true })
              .order("id", { ascending: true })
              .range(start, start + 999)
            if (error) throw error
            rows.push(...(data ?? []))
            if (!data || data.length < 1000) break
          }

          const started: ReportCustomer[] = []
          for (let start = 0; ; start += 1000) {
            const { data, error } = await supabase
              .from("customers")
              .select("id, name, email, phone, account_id, start_date, price")
              .gte("start_date", `${key}-01`)
              .lt("start_date", nextMonthStart(key))
              .order("start_date", { ascending: true })
              .order("id", { ascending: true })
              .range(start, start + 999)
            if (error) throw error
            started.push(...(data ?? []))
            if (!data || data.length < 1000) break
          }

          const known = new Set(started.map((c) => c.id))
          const missing = Array.from(new Set(rows.map((r) => r.customer_id))).filter((id) => !known.has(id))
          const others: ReportCustomer[] = []
          for (let index = 0; index < missing.length; index += 200) {
            const { data, error } = await supabase
              .from("customers")
              .select("id, name, email, phone, account_id, start_date, price")
              .in("id", missing.slice(index, index + 200))
            if (error) throw error
            others.push(...(data ?? []))
          }

          setMonthCustomers((prev) => ({ ...prev, [key]: started }))
          setRenewalCustomers((prev) => ({ ...prev, ...Object.fromEntries(others.map((c) => [c.id, c])) }))
          setRenewals((prev) => ({ ...prev, [key]: rows }))
        } catch (error) {
          console.error("Error loading renewals report:", error)
          setErrors((prev) => ({ ...prev, [key]: true }))
        } finally {
          loading.current.delete(key)
        }
      })()
    }
  }, [dayMonth, month, renewals, supabase])

  const accountById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
  const customerById = useMemo(() => {
    const map = new Map<string, ReportCustomer>(Object.entries(renewalCustomers))
    for (const list of Object.values(monthCustomers)) for (const c of list) map.set(c.id, c)
    return map
  }, [monthCustomers, renewalCustomers])

  const describe = (accountId: string | null, customer: ReportCustomer | undefined) => {
    const account = accountId ? accountById.get(accountId) : undefined
    const product = account?.account_type?.trim() || account?.platform?.trim() || "غير محدد"
    // Private accounts, and pooled accounts whose name is not a login email (e.g. "Canva", "capcut"),
    // are subscribed on the customer's own email
    const onCustomerEmail = !account || account.max_slots === 1 || product.includes("خاص") || !account.name.includes("@")
    return {
      product,
      accountLabel: onCustomerEmail ? CUSTOMER_EMAIL_LABEL : account!.name,
      accountDisplay: onCustomerEmail ? customer?.email || CUSTOMER_EMAIL_LABEL : account!.name,
    }
  }

  const salesOfMonth = (key: string): Sale[] => {
    const sales: Sale[] = []
    for (const customer of monthCustomers[key] ?? []) {
      if (!customer.start_date?.startsWith(key)) continue
      sales.push({
        id: `n-${customer.id}`,
        day: customer.start_date.slice(0, 10),
        kind: "new",
        customerName: customer.name,
        phone: customer.phone ?? "",
        paid: Number(customer.price) || 0,
        ...describe(customer.account_id, customer),
      })
    }
    for (const renewal of renewals[key] ?? []) {
      const customer = customerById.get(renewal.customer_id)
      sales.push({
        id: `r-${renewal.id}`,
        day: dayKey(new Date(renewal.created_at)),
        kind: "renewal",
        customerName: customer?.name ?? "—",
        phone: customer?.phone ?? "",
        paid: Number(renewal.price) || 0,
        ...describe(renewal.account_id ?? customer?.account_id ?? null, customer),
      })
    }
    return sales
  }

  const daySales = useMemo(() => salesOfMonth(dayMonth).filter((s) => s.day === day), [monthCustomers, renewalCustomers, accounts, renewals, day, dayMonth]) // eslint-disable-line react-hooks/exhaustive-deps
  const monthSales = useMemo(() => salesOfMonth(month), [monthCustomers, renewalCustomers, accounts, renewals, month]) // eslint-disable-line react-hooks/exhaustive-deps

  const perDay = useMemo(() => {
    const map = new Map<string, { created: number; renewed: number; revenue: number }>()
    for (const sale of monthSales) {
      const row = map.get(sale.day) ?? { created: 0, renewed: 0, revenue: 0 }
      if (sale.kind === "new") row.created++
      else row.renewed++
      row.revenue += sale.paid
      map.set(sale.day, row)
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]))
  }, [monthSales])

  const monthOptions = useMemo(() => {
    const now = new Date()
    return Array.from({ length: 12 }, (_, i) => {
      const date = new Date(now.getFullYear(), now.getMonth() - i, 1)
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`
    })
  }, [])
  const monthSelectOptions = monthOptions.includes(month) ? monthOptions : [month, ...monthOptions]

  const dayCreated = daySales.filter((s) => s.kind === "new").length
  const monthCreated = monthSales.filter((s) => s.kind === "new").length
  const dayLoading = !renewals[dayMonth] && !errors[dayMonth]
  const monthLoading = !renewals[month] && !errors[month]

  const dayText = buildGroupText(`تقرير يوم ${day}`, daySales, showMoney)
  const monthText = buildGroupText(`تقرير شهر ${monthLabel(month)}`, monthSales, showMoney)

  return (
    <div className="flex flex-col gap-10">
      {/* ---------- Daily ---------- */}
      <section ref={dailyRef} className="flex flex-col gap-5" aria-labelledby="daily-report-heading">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 id="daily-report-heading" className="text-xl font-bold sm:text-2xl">التقرير اليومي</h2>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" aria-label="اليوم التالي" onClick={() => setDay(shiftDay(day, 1))}>
              <ChevronRight className="size-4" />
            </Button>
            <Input
              type="date"
              aria-label="اختر اليوم"
              value={day}
              max={todayKey}
              onChange={(event) => event.target.value && setDay(event.target.value)}
              className="w-44"
            />
            <Button variant="outline" size="icon" aria-label="اليوم السابق" onClick={() => setDay(shiftDay(day, -1))}>
              <ChevronLeft className="size-4" />
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDay(todayKey)} disabled={day === todayKey}>اليوم</Button>
          </div>
        </div>

        {errors[dayMonth] && <p className="text-sm text-red-600" role="alert">تعذر تحميل التجديدات لهذا الشهر، والأرقام قد تكون ناقصة.</p>}
        {dayLoading && <p className="text-sm text-muted-foreground">جارٍ تحميل التجديدات...</p>}

        <div className={`grid gap-3 ${showMoney ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
          <Stat label="إجمالي الاشتراكات" value={daySales.length} />
          <Stat label="جديد" value={dayCreated} />
          <Stat label="تجديد" value={daySales.length - dayCreated} />
          {showMoney && <Stat label="الإيراد" value={money(daySales.reduce((sum, s) => sum + s.paid, 0))} />}
        </div>

        <ProductTable sales={daySales} />

        <div>
          <h3 className="mb-2 font-semibold">عمليات اليوم</h3>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  {["العميل", "التليفون", "المنتج", "النوع", "الحساب / الإيميل", ...(showMoney ? ["المدفوع"] : [])].map((head) => (
                    <th key={head} className="whitespace-nowrap px-3 py-2 text-right font-medium">{head}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {daySales.map((sale) => (
                  <tr key={sale.id} className="border-t">
                    <td className="whitespace-nowrap px-3 py-2 font-medium">{sale.customerName}</td>
                    <td className="whitespace-nowrap px-3 py-2" dir="ltr">{sale.phone || "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2">{sale.product}</td>
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${sale.kind === "new" ? "bg-green-100 text-green-700" : "bg-blue-100 text-blue-700"}`}>
                        {sale.kind === "new" ? "جديد" : "تجديد"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2" dir="ltr">{sale.accountDisplay}</td>
                    {showMoney && <td className="whitespace-nowrap px-3 py-2">{money(sale.paid)}</td>}
                  </tr>
                ))}
                {daySales.length === 0 && (
                  <tr><td colSpan={showMoney ? 6 : 5} className="h-20 text-center text-muted-foreground">لا توجد عمليات في هذا اليوم</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-semibold">نص التقرير للجروب</h3>
            <CopyButton text={dayText} label="نسخ التقرير اليومي" />
          </div>
          <pre className="whitespace-pre-wrap rounded-lg border bg-muted/30 p-4 text-sm leading-relaxed" dir="rtl">{dayText}</pre>
        </div>
      </section>

      {/* ---------- Monthly ---------- */}
      <section className="flex flex-col gap-5" aria-labelledby="monthly-report-heading">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 id="monthly-report-heading" className="text-xl font-bold sm:text-2xl">التقرير الشهري — {monthLabel(month)}</h2>
          <select
            aria-label="اختر الشهر"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            {monthSelectOptions.map((key) => (
              <option key={key} value={key}>{monthLabel(key)}</option>
            ))}
          </select>
        </div>

        {errors[month] && <p className="text-sm text-red-600" role="alert">تعذر تحميل التجديدات لهذا الشهر، والأرقام قد تكون ناقصة.</p>}
        {monthLoading && <p className="text-sm text-muted-foreground">جارٍ تحميل التجديدات...</p>}

        <div className={`grid gap-3 ${showMoney ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
          <Stat label="إجمالي الاشتراكات" value={monthSales.length} />
          <Stat label="جديد" value={monthCreated} />
          <Stat label="تجديد" value={monthSales.length - monthCreated} />
          {showMoney && <Stat label="الإيراد" value={money(monthSales.reduce((sum, s) => sum + s.paid, 0))} />}
        </div>

        <ProductTable sales={monthSales} />

        <div>
          <h3 className="mb-2 font-semibold">يوم بيوم</h3>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  {["اليوم", "جديد", "تجديد", "الإجمالي", ...(showMoney ? ["الإيراد"] : [])].map((head) => (
                    <th key={head} className="whitespace-nowrap px-3 py-2 text-right font-medium">{head}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {perDay.map(([key, row]) => (
                  <tr
                    key={key}
                    className="cursor-pointer border-t hover:bg-muted/40"
                    onClick={() => {
                      setDay(key)
                      dailyRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
                    }}
                  >
                    <td className="whitespace-nowrap px-3 py-2 font-medium text-emerald-700 underline-offset-2 hover:underline">{key}</td>
                    <td className="px-3 py-2">{row.created}</td>
                    <td className="px-3 py-2">{row.renewed}</td>
                    <td className="px-3 py-2 font-semibold">{row.created + row.renewed}</td>
                    {showMoney && <td className="whitespace-nowrap px-3 py-2">{money(row.revenue)}</td>}
                  </tr>
                ))}
                {perDay.length === 0 && (
                  <tr><td colSpan={showMoney ? 5 : 4} className="h-20 text-center text-muted-foreground">لا توجد اشتراكات في هذا الشهر</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">اضغط على أي يوم لفتحه في التقرير اليومي.</p>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-semibold">نص التقرير للجروب</h3>
            <CopyButton text={monthText} label="نسخ التقرير الشهري" />
          </div>
          <pre className="whitespace-pre-wrap rounded-lg border bg-muted/30 p-4 text-sm leading-relaxed" dir="rtl">{monthText}</pre>
        </div>
      </section>
    </div>
  )
}
