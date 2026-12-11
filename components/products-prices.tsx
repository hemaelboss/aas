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
  max_slots: number
  subscription_period: "monthly" | "quarterly" | "yearly" | null
  expiry_date: string | null
}

const periods: Record<NonNullable<AccountSummary["subscription_period"]>, string> = {
  monthly: "شهري",
  quarterly: "كل 3 أشهر",
  yearly: "سنوي",
}

export function ProductsPrices({ accounts }: { accounts: AccountSummary[] }) {
  const [search, setSearch] = useState("")
  const normalizedSearch = search.trim().toLocaleLowerCase()
  const filteredAccounts = accounts.filter((account) =>
    `${account.name} ${account.platform}`.toLocaleLowerCase().includes(normalizedSearch),
  )
  const today = new Date()
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`

  return (
    <section className="flex flex-col gap-5" aria-labelledby="products-prices-heading">
      <div className="flex flex-col gap-2">
        <h2 id="products-prices-heading" className="text-xl font-bold sm:text-2xl">المنتجات والأسعار</h2>
        <p className="text-sm text-muted-foreground">عرض الحسابات وأسعارها المسجلة حالياً. البيانات للقراءة فقط.</p>
      </div>
      <div className="rounded-lg border bg-muted/40 p-4 text-sm leading-relaxed text-muted-foreground" role="note">
        نوع الحساب والتكلفة الفعلية والربح غير متاحة في البيانات الحالية، لذلك لا تُعرض قيم تقديرية لها.
      </div>
      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute right-3 top-3 size-4 text-muted-foreground" aria-hidden="true" />
        <Input aria-label="بحث في المنتجات والحسابات" placeholder="بحث باسم الحساب أو المنصة..." value={search} onChange={(event) => setSearch(event.target.value)} className="pr-9" />
      </div>
      <div className="overflow-hidden rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/50">
              <TableHead className="text-right">الحساب</TableHead>
              <TableHead className="text-right">المنصة</TableHead>
              <TableHead className="text-right">السعر المسجل</TableHead>
              <TableHead className="text-right">المقاعد</TableHead>
              <TableHead className="text-right">مدة الاشتراك</TableHead>
              <TableHead className="text-right">تاريخ الانتهاء</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredAccounts.map((account) => (
              <TableRow key={account.id}>
                <TableCell className="font-medium">{account.name}</TableCell>
                <TableCell>{account.platform}</TableCell>
                <TableCell>{account.price == null ? "غير محدد" : `${Number(account.price).toLocaleString("ar-EG")} ج.م`}</TableCell>
                <TableCell>{account.max_slots}</TableCell>
                <TableCell>{account.subscription_period ? periods[account.subscription_period] : "غير محددة"}</TableCell>
                <TableCell>{account.expiry_date ? `${account.expiry_date} (${account.expiry_date < todayKey ? "منتهي" : "لم ينتهِ"})` : "غير محدد"}</TableCell>
              </TableRow>
            ))}
            {filteredAccounts.length === 0 && (
              <TableRow><TableCell colSpan={6} className="h-24 text-center text-muted-foreground">{search ? "لا توجد حسابات مطابقة للبحث" : "لا توجد حسابات مسجلة"}</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </section>
  )
}
