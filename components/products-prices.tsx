"use client"

import { useState } from "react"
import { Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

type AccountSummary = {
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

const periodDays: Record<NonNullable<AccountSummary["subscription_period"]>, number> = {
  monthly: 30,
  quarterly: 90,
  yearly: 365,
}

const formatMoney = (value: number | null | undefined) =>
  value == null || !Number.isFinite(Number(value)) ? "غير متاح" : `${Number(value).toLocaleString("ar-EG", { maximumFractionDigits: 2 })} ج.م`

export function ProductsPrices({ accounts }: { accounts: AccountSummary[] }) {
  const [search, setSearch] = useState("")
  const normalizedSearch = search.trim().toLocaleLowerCase()
  const filteredAccounts = accounts.filter((account) =>
    `${account.name} ${account.platform} ${account.account_type || ""}`.toLocaleLowerCase().includes(normalizedSearch),
  )
  const today = new Date()
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`

  return (
    <section className="flex flex-col gap-5" aria-labelledby="products-prices-heading">
      <div className="flex flex-col gap-2">
        <h2 id="products-prices-heading" className="text-xl font-bold sm:text-2xl">المنتجات والأسعار</h2>
        <p className="text-sm text-muted-foreground">ملخص سعر البيع والتكلفة والربح لكل حساب.</p>
      </div>
      <div className="rounded-lg border bg-muted/40 p-4 text-sm leading-relaxed text-muted-foreground" role="note">
        تُحسب تكلفة الاشتراك بتوزيع تكلفة الخطة على المقاعد، والربح = سعر البيع − تكلفة الاشتراك. الحقول الجديدة لا تُحفَظ قبل تحديث قاعدة البيانات؛ لذلك ستظهر القيم غير المسجلة على أنها غير متاحة.
      </div>
      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute right-3 top-3 size-4 text-muted-foreground" aria-hidden="true" />
        <Input aria-label="بحث في المنتجات والحسابات" placeholder="بحث باسم الحساب أو المنصة أو النوع..." value={search} onChange={(event) => setSearch(event.target.value)} className="pr-9" />
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/50">
              <TableHead className="whitespace-nowrap text-right">المنتج / الحساب</TableHead>
              <TableHead className="whitespace-nowrap text-right">النوع</TableHead>
              <TableHead className="whitespace-nowrap text-right">سعر البيع</TableHead>
              <TableHead className="whitespace-nowrap text-right">تكلفة الحساب</TableHead>
              <TableHead className="whitespace-nowrap text-right">المقاعد</TableHead>
              <TableHead className="whitespace-nowrap text-right">المدة (يوم)</TableHead>
              <TableHead className="whitespace-nowrap text-right">تكلفة الاشتراك</TableHead>
              <TableHead className="whitespace-nowrap text-right">ربح الاشتراك</TableHead>
              <TableHead className="whitespace-nowrap text-right">نسبة الربح</TableHead>
              <TableHead className="whitespace-nowrap text-right">الحالة</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredAccounts.map((account) => {
              const accountCost = account.actual_subscription_cost
              const perSubscriptionCost = accountCost != null && account.max_slots > 0 ? Number(accountCost) / account.max_slots : null
              const profit = perSubscriptionCost != null && account.price != null ? Number(account.price) - perSubscriptionCost : null
              const margin = profit != null && Number(account.price) > 0 ? (profit / Number(account.price)) * 100 : null
              const expired = Boolean(account.expiry_date && account.expiry_date < todayKey)

              return (
                <TableRow key={account.id}>
                  <TableCell className="whitespace-nowrap font-medium">{account.name} <span className="text-muted-foreground">· {account.platform}</span></TableCell>
                  <TableCell className="whitespace-nowrap">{account.account_type || "غير محدد"}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatMoney(account.price)}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatMoney(accountCost)}</TableCell>
                  <TableCell>{account.max_slots}</TableCell>
                  <TableCell>{account.subscription_period ? periodDays[account.subscription_period] : "غير محدد"}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatMoney(perSubscriptionCost)}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatMoney(profit)}</TableCell>
                  <TableCell>{margin == null ? "غير متاح" : `${margin.toLocaleString("ar-EG", { maximumFractionDigits: 1 })}٪`}</TableCell>
                  <TableCell className="whitespace-nowrap">{account.expiry_date ? (expired ? "منتهي" : "نشط") : "غير محدد"}</TableCell>
                </TableRow>
              )
            })}
            {filteredAccounts.length === 0 && (
              <TableRow><TableCell colSpan={10} className="h-24 text-center text-muted-foreground">{search ? "لا توجد حسابات مطابقة للبحث" : "لا توجد حسابات مسجلة"}</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </section>
  )
}
