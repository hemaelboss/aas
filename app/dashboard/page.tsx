"use client"

import type React from "react"

import { useEffect, useMemo, useRef, useState } from "react"
import { createBrowserClient } from "@/lib/supabase/client"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import {
  Users,
  CreditCard,
  UserPlus,
  Plus,
  Pencil,
  Trash2,
  Search,
  LogOut,
  ShieldCheck,
  DollarSign,
  TrendingUp,
  AlertCircle,
  MessageCircle,
  Calendar,
  Clock,
  CheckCircle,
  XCircle,
  FileDown,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { cn } from "@/lib/utils"
import { ProductsPrices } from "@/components/products-prices"
import { DailyReport } from "@/components/daily-report"
import { CustomerProfile } from "@/components/customer-profile"
import { AccountTypeCombobox, collectAccountTypes } from "@/components/account-type-combobox"

type Customer = {
  id: string
  name: string
  email: string | null
  phone: string | null
  account_id: string | null
  start_date: string
  end_date: string
  price: number
  status: "active" | "expired" | "cancelled"
  auto_notifications: boolean
  created_at: string
}

type Account = {
  id: string
  name: string
  platform: string
  email: string | null
  password: string | null
  max_slots: number
  subscription_period: "monthly" | "quarterly" | "yearly" | null
  expiry_date: string | null
  price: number | null
  account_type?: string | null
  actual_subscription_cost?: number | null
  /** Set by the "convert to expired" button, regardless of the expiry date */
  manually_expired?: boolean | null
  created_at: string
  updated_at: string
}

type Admin = {
  id: string
  email: string
  full_name: string
  role: "super_admin" | "admin"
  created_at: string
}

/** Expired = marked expired by hand, or the expiry date has passed. */
const isAccountExpired = (account: { expiry_date: string | null; manually_expired?: boolean | null }) =>
  account.manually_expired === true || Boolean(account.expiry_date && new Date(account.expiry_date) < new Date())

const CUSTOMER_COLUMNS =
  "id,name,email,phone,account_id,start_date,end_date,price,status,auto_notifications,created_at"
const PAGE_FETCH_SIZE = 1000
const MAX_PARALLEL_PAGES = 4

async function fetchAllPages<T>(
  queryForRange: (from: number, to: number, includeCount: boolean) => any,
): Promise<T[]> {
  const firstPage = await queryForRange(0, PAGE_FETCH_SIZE - 1, true)
  if (firstPage.error) throw firstPage.error

  const rows = [...(firstPage.data ?? [])] as T[]
  const pageCount = Math.ceil((firstPage.count ?? rows.length) / PAGE_FETCH_SIZE)

  for (let firstPageIndex = 1; firstPageIndex < pageCount; firstPageIndex += MAX_PARALLEL_PAGES) {
    const pageIndexes = Array.from(
      { length: Math.min(MAX_PARALLEL_PAGES, pageCount - firstPageIndex) },
      (_, index) => firstPageIndex + index,
    )
    const pages = await Promise.all(
      pageIndexes.map(async (pageIndex) => {
        const { data, error } = await queryForRange(
          pageIndex * PAGE_FETCH_SIZE,
          (pageIndex + 1) * PAGE_FETCH_SIZE - 1,
          false,
        )
        if (error) throw error
        return (data ?? []) as T[]
      }),
    )
    rows.push(...pages.flat())
  }

  return rows
}

export default function DashboardPage() {
  const router = useRouter()
  const [supabase, setSupabase] = useState<any>(null)

  const [customers, setCustomers] = useState<Customer[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [accountTypeExtras, setAccountTypeExtras] = useState<string[]>([])
  const [admins, setAdmins] = useState<Admin[]>([])
  const [currentAdmin, setCurrentAdmin] = useState<Admin | null>(null)
  const [searchTerm, setSearchTerm] = useState("")
  const [globalSearchTerm, setGlobalSearchTerm] = useState("")
  const [selectedAccountFilter, setSelectedAccountFilter] = useState<string>("all")
  const [startDateFilter, setStartDateFilter] = useState<string>("")
  const [endDateFilter, setEndDateFilter] = useState<string>("")
  const [accountSearchTerm, setAccountSearchTerm] = useState<string>("")
  const [showExpiringOnly, setShowExpiringOnly] = useState(false)
  const [activeTab, setActiveTab] = useState("overview")
  const [loadError, setLoadError] = useState(false)
  // Heavy work runs in the database (scripts/014_dashboard_functions.sql); the full customers list loads in the background
  const [rpcAvailable, setRpcAvailable] = useState(true)
  const [customersReady, setCustomersReady] = useState(false)
  const [overview, setOverview] = useState<any>(null)
  const [customersPage, setCustomersPage] = useState<{ total: number; rows: Customer[] }>({ total: 0, rows: [] })
  const [customersPageLoading, setCustomersPageLoading] = useState(false)
  const [dataVersion, setDataVersion] = useState(0)
  // Expired tab: one page at a time from the database (scripts/016_expired_functions.sql)
  const [expiredRpcOk, setExpiredRpcOk] = useState(true)
  const [expiredAccountCounts, setExpiredAccountCounts] = useState<Record<string, number> | null>(null)
  const [expiredData, setExpiredData] = useState<{ total: number; rows: Customer[] } | null>(null)
  // Per-account numbers and subscribers for the visible accounts, computed by the database (scripts/015_account_details.sql)
  type AccountDetail = {
    active_count: number
    expired_count: number
    subscribers: { id: string; name: string; end_date: string; status: string }[]
    renewals_count: number | null
    total_paid: number | null
  }
  const [accountDetails, setAccountDetails] = useState<Record<string, AccountDetail>>({})
  const [accountDetailsFailed, setAccountDetailsFailed] = useState(false)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [modalType, setModalType] = useState<
    "addCustomer" | "editCustomer" | "renewCustomer" | "addAccount" | "editAccount" | "addAdmin"
  >("addCustomer")
  const [editingItem, setEditingItem] = useState<any>(null)
  const [formData, setFormData] = useState<any>({})
  const [monthlyStats, setMonthlyStats] = useState<any[]>([])
  const [monthlyRevenue, setMonthlyRevenue] = useState(0)
  const [loading, setLoading] = useState(true)
  // Only the first load blocks the page; later refreshes update data in place so the open tab and forms stay
  const hasLoadedRef = useRef(false)
  // Subscriptions already sent to auto-expire in this session, so a no-op update can never loop
  const expireAttemptedRef = useRef<Set<string>>(new Set())
  const [showExportModal, setShowExportModal] = useState(false)
  const [accountSearchInput, setAccountSearchInput] = useState("")
  const [showAccountDropdown, setShowAccountDropdown] = useState(false)
  const [exportOptions, setExportOptions] = useState({
    dataTypes: { customers: true, accounts: true, renewals: true },
    customerFilters: { status: "all", expiringOnly: false, accountId: "", platform: "" },
    accountFilters: { status: "all", platform: "" },
    dateRange: { start: "", end: "" },
  })

  const [subscriberPage, setSubscriberPage] = useState(1)
  const [expiredPage, setExpiredPage] = useState(1)
  const [accountPage, setAccountPage] = useState(1)
  const pageSize = 10

  const [monthlyRenewals, setMonthlyRenewals] = useState<any[]>([])
  
  // Time filters for each tab
  const [tabTimeFilters, setTabTimeFilters] = useState({
    customers: { startDate: "", endDate: "" },
    renewals: { startDate: "", endDate: "" },
    expired: { startDate: "", endDate: "" },
    accounts: { startDate: "", endDate: "" },
    expiredAccounts: { startDate: "", endDate: "" },
  })

  useEffect(() => {
    // Initialize Supabase client after component mounts
    const client = createBrowserClient()
    if (client) {
      setSupabase(client)
    } else {
      console.error("[v0] Failed to initialize Supabase client")
    }
  }, [])

  useEffect(() => {
    if (!supabase) return

    const initializeDashboard = async () => {
      try {
        const admin = await checkAuth()
        if (admin) await loadData(admin.role)
      } catch (error) {
        console.error("Error initializing dashboard:", error)
      }
    }

    void initializeDashboard()
  }, [supabase])

  useEffect(() => {
    if (customers.length > 0) {
      autoExpireSubscriptions()
    }
  }, [customers])

  // Subscribers tab: one page at a time, searched and filtered inside the database
  useEffect(() => {
    if (!supabase || !rpcAvailable || activeTab !== "customers") return
    let cancelled = false
    const timer = setTimeout(async () => {
      setCustomersPageLoading(true)
      const { data, error } = await supabase.rpc("customers_page", {
        p_search: searchTerm,
        p_account: selectedAccountFilter === "all" ? null : selectedAccountFilter,
        p_start: startDateFilter || null,
        p_end: endDateFilter || null,
        p_expiring: showExpiringOnly,
        p_limit: pageSize,
        p_offset: (subscriberPage - 1) * pageSize,
      })
      if (cancelled) return
      if (error || !data) {
        console.error("customers_page failed, using the in-browser list:", error)
        setRpcAvailable(false)
      } else {
        setCustomersPage(data)
      }
      setCustomersPageLoading(false)
    }, searchTerm ? 300 : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [supabase, rpcAvailable, activeTab, searchTerm, selectedAccountFilter, startDateFilter, endDateFilter, showExpiringOnly, subscriberPage, dataVersion])
  const checkAuth = async (): Promise<Admin | null> => {
    if (!supabase) return null

    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      router.push("/auth/login")
      return null
    }

    const { data: admin, error } = await supabase.from("admins").select("*").eq("id", user.id).single()
    if (error || !admin) {
      router.push("/auth/login")
      return null
    }

    setCurrentAdmin(admin)
    return admin
  }

  const autoExpireSubscriptions = async () => {
    const today = new Date().toISOString().split("T")[0]
    const expiredCustomers = customers.filter(
      (customer) =>
        customer.status === "active" && customer.end_date < today && !expireAttemptedRef.current.has(customer.id),
    )
    const expiredIds = expiredCustomers.map((customer) => customer.id)
    expiredIds.forEach((id) => expireAttemptedRef.current.add(id))
    const batchSize = 100
    const concurrentBatches = 4
    const batches = Array.from({ length: Math.ceil(expiredIds.length / batchSize) }, (_, index) =>
      expiredIds.slice(index * batchSize, (index + 1) * batchSize),
    )

    for (let index = 0; index < batches.length; index += concurrentBatches) {
      const results = await Promise.all(
        batches.slice(index, index + concurrentBatches).map((ids) =>
          supabase.from("customers").update({ status: "expired" }).in("id", ids),
        ),
      )
      const failedUpdate = results.find((result: any) => result.error)
      if (failedUpdate?.error) {
        console.error("Error expiring subscriptions:", failedUpdate.error)
        expiredIds.forEach((id) => expireAttemptedRef.current.delete(id))
        return
      }
    }

    if (expiredIds.length > 0) {
      await afterWrite(() => refreshCustomers(expiredIds))
    }
  }

  const fetchMonthlyRenewals = async (adminRole?: Admin["role"]) => {
    const currentMonth = new Date().toISOString().slice(0, 7)
    const canViewRevenue = (adminRole ?? currentAdmin?.role) === "super_admin"
    const renewalColumns = canViewRevenue
      ? "id,customer_id,account_id,old_end_date,new_end_date,price,created_at,customers(name),accounts(name)"
      : "id,customer_id,account_id,old_end_date,new_end_date,created_at,customers(name),accounts(name)"
    const renewalsData = await fetchAllPages<any>((from, to, includeCount) =>
      supabase
        .from("renewals")
        .select(renewalColumns, includeCount ? { count: "exact" } : undefined)
        .gte("created_at", `${currentMonth}-01`)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to),
    )
    const latestRenewalByCustomer = new Map<string, any>()
    for (const renewal of renewalsData) {
      if (!latestRenewalByCustomer.has(renewal.customer_id)) {
        latestRenewalByCustomer.set(renewal.customer_id, renewal)
      }
    }
    setMonthlyRenewals(Array.from(latestRenewalByCustomer.values()))
  }

  const refreshStats = async () => {
    const currentMonth = new Date().toISOString().slice(0, 7)
    const statsData = await fetch("/api/stats/monthly", { signal: AbortSignal.timeout(30000) })
      .then((response) => response.json())
      .catch((error) => {
        console.error("Error loading monthly statistics:", error)
        return null
      })
    if (statsData?.data) {
      setMonthlyStats(statsData.data)
      const currentMonthStats = statsData.data.find((stat: any) => stat.month === currentMonth)
      setMonthlyRevenue(currentMonthStats?.revenue || 0)
    }
  }

  const refreshAccounts = async () => {
    const { data, error } = await supabase.from("accounts").select("*").order("created_at", { ascending: false })
    if (error) throw error
    setAccounts(data ?? [])
  }

  /** Run a refresh after a successful write; if it fails, reload everything instead of reporting a failed save. */
  const afterWrite = async (refresh: () => Promise<unknown>) => {
    try {
      await refresh()
    } catch (error) {
      console.error("Refresh after save failed, reloading everything:", error)
      void loadData()
    }
    // Re-read the database-computed numbers and the visible page
    setDataVersion((version) => version + 1)
  }

  /** Re-read only the given customers and merge them in; removed ids are dropped. */
  const refreshCustomers = async (ids: string[], removedIds: string[] = []) => {
    const rows: Customer[] = []
    for (let index = 0; index < ids.length; index += 200) {
      const { data, error } = await supabase
        .from("customers")
        .select(CUSTOMER_COLUMNS)
        .in("id", ids.slice(index, index + 200))
      if (error) throw error
      rows.push(...((data ?? []) as Customer[]))
    }
    setCustomers((prev) => {
      const byId = new Map(prev.map((customer) => [customer.id, customer]))
      removedIds.forEach((id) => byId.delete(id))
      rows.forEach((row) => byId.set(row.id, row))
      return Array.from(byId.values()).sort((a, b) => b.created_at.localeCompare(a.created_at))
    })
  }

  const loadData = async (adminRole?: Admin["role"]) => {
    try {
      if (!hasLoadedRef.current) setLoading(true)
      const customerQuery = (from: number, to: number, includeCount: boolean) =>
        supabase
          .from("customers")
          .select(CUSTOMER_COLUMNS, includeCount ? { count: "exact" } : undefined)
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to)

      const withTimeout = <T,>(promise: Promise<T>, ms = 60000) =>
        Promise.race([
          promise,
          new Promise<T>((_, reject) => setTimeout(() => reject(new Error("انتهت مهلة تحميل البيانات")), ms)),
        ])

      // Small, fast requests first: accounts, admins and the overview numbers computed by the database
      const [accountsRes, adminsRes, overviewRes] = await withTimeout(
        Promise.all([
          supabase.from("accounts").select("*").order("created_at", { ascending: false }),
          supabase.from("admins").select("*").order("created_at", { ascending: false }),
          supabase.rpc("dashboard_overview"),
        ]),
      )
      if (accountsRes.data) setAccounts(accountsRes.data)
      if (adminsRes.data) setAdmins(adminsRes.data)

      const useDatabaseFunctions = !overviewRes.error && overviewRes.data != null
      setRpcAvailable(useDatabaseFunctions)
      if (useDatabaseFunctions) {
        setOverview(overviewRes.data)
      } else {
        console.warn("dashboard_overview() is not available; using the full in-browser load", overviewRes.error)
      }

      const loadAllCustomers = async () => {
        const all = await withTimeout(fetchAllPages<Customer>(customerQuery), 180000)
        setCustomers(all)
        setCustomersReady(true)
      }

      if (useDatabaseFunctions) {
        // First paint right away; everything that still needs every customer finishes in the background
        hasLoadedRef.current = true
        setLoadError(false)
        setLoading(false)
        setDataVersion((version) => version + 1)
        await Promise.all([
          loadAllCustomers().catch((error) => {
            console.error("Error loading all customers:", error)
            setLoadError(true)
          }),
          fetchMonthlyRenewals(adminRole).catch((error) => {
            console.error("Error loading current month renewals:", error)
          }),
          refreshStats(),
        ])
      } else {
        await loadAllCustomers()
        hasLoadedRef.current = true
        setLoadError(false)
        setLoading(false)
        await Promise.all([
          fetchMonthlyRenewals(adminRole).catch((error) => {
            console.error("Error loading current month renewals:", error)
          }),
          refreshStats(),
        ])
      }
    } catch (error) {
      console.error("Error loading data:", error)
      setLoadError(true)
    } finally {
      hasLoadedRef.current = true
      setLoading(false)
    }
  }

  // Expiring in the next 7 days, derived from the customers list (kept up to date by refreshCustomers)
  const expiringCustomers = useMemo(() => {
    const today = new Date()
    const sevenDaysLater = new Date()
    sevenDaysLater.setDate(today.getDate() + 7)
    return customers.filter((customer) => {
      if (customer.status !== "active") return false
      const endDate = new Date(customer.end_date)
      return endDate >= today && endDate <= sevenDaysLater
    })
  }, [customers])

  const handleLogout = async () => {
    await supabase.auth.signOut()
    router.push("/auth/login")
  }

  const openModal = (type: typeof modalType, item: any = null) => {
    setModalType(type)
    setEditingItem(item)
  if (item) {
  const initialAccount = accounts.find((account) => account.id === item.account_id)
  setAccountSearchInput(initialAccount ? `${initialAccount.platform} - ${initialAccount.name}` : "")
  setFormData(type === "renewCustomer" ? {
    renewal_email: item.email || "",
    renewal_account_id: item.account_id || "",
    renewal_start_date: item.end_date,
    renewal_days: "30",
    renewal_price: item.price ?? "",
  } : { ...item })
  // If editing a customer, set the account name in search field
      if ((type === "editCustomer" || type === "addCustomer") && item.account_id) {
        const selectedAccount = accounts.find(a => a.id === item.account_id)
        if (selectedAccount) {
          setAccountSearchInput(`${selectedAccount.platform} - ${selectedAccount.name}`)
        }
      }
    } else {
      setFormData({})
      setAccountSearchInput("")
    }
    setShowAccountDropdown(false)
    setIsModalOpen(true)
  }

  const closeModal = () => {
    setIsModalOpen(false)
    setEditingItem(null)
    setFormData({})
    setAccountSearchInput("")
    setShowAccountDropdown(false)
  }

  const handleOpenExportModal = () => {
    setExportOptions({
      dataTypes: { customers: true, accounts: true, renewals: true },
      customerFilters: { status: "all", expiringOnly: false, accountId: "", platform: "" },
      accountFilters: { status: "all", platform: "" },
      dateRange: { start: "", end: "" },
    })
    setShowExportModal(true)
  }

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target
    const checked = (e.target as HTMLInputElement).checked
    setFormData((prev: any) => ({
      ...prev,
      [name]: type === "checkbox" ? checked : value,
    }))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      if (modalType === "addCustomer") {
        const endDate = formData.end_date

        const { data: newCustomer, error } = await supabase
          .from("customers")
          .insert({
            name: formData.name,
            email: formData.email,
            phone: formData.phone,
            account_id: formData.account_id,
            start_date: formData.start_date,
            end_date: endDate,
            price: Number(formData.price),
            status: "active",
            auto_notifications: formData.auto_notifications ?? true,
          })
          .select()
          .single()

        if (error) throw error

        if (formData.auto_notifications && formData.email) {
          await fetch("/api/notifications/send", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              customer_id: newCustomer.id,
              type: "subscription_start",
            }),
          })
        }

        await afterWrite(() => refreshCustomers([newCustomer.id]))
        void refreshStats()
      } else if (modalType === "renewCustomer") {
        const customer = editingItem
        const renewalStart = formData.renewal_start_date || customer.end_date
        const renewalDays = Number(formData.renewal_days)
        if (!Number.isInteger(renewalDays) || renewalDays <= 0) throw new Error("مدة التجديد غير صحيحة")
        const newEnd = new Date(`${renewalStart}T00:00:00`)
        newEnd.setDate(newEnd.getDate() + renewalDays)
        const newEndDate = newEnd.toISOString().split("T")[0]
        const renewalPrice = Number(formData.renewal_price)
        if (!Number.isFinite(renewalPrice) || renewalPrice < 0) throw new Error("قيمة التجديد غير صحيحة")
        const renewalEmail = String(formData.renewal_email || "").trim()
        if (renewalEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(renewalEmail)) {
          throw new Error("البريد الإلكتروني غير صحيح")
        }
        const renewalAccountId = String(formData.renewal_account_id || customer.account_id || "")
        if (!renewalAccountId) throw new Error("يجب اختيار الحساب")

        const { error } = await supabase.from("customers").update({
          email: renewalEmail || null,
          account_id: renewalAccountId,
          end_date: newEndDate,
          price: renewalPrice,
          status: "active",
        }).eq("id", customer.id)
        if (error) throw error

        const { error: renewalError } = await supabase.from("renewals").insert({
          customer_id: customer.id,
          account_id: renewalAccountId,
          old_end_date: customer.end_date,
          new_end_date: newEndDate,
          price: renewalPrice,
        })
        if (renewalError) throw renewalError

        await afterWrite(() => refreshCustomers([customer.id]))
        await fetchMonthlyRenewals().catch((error) => console.error("Error refreshing renewals:", error))
        void refreshStats()
      } else if (modalType === "editCustomer") {
        // Check if end_date changed (renewal via edit)
        const oldEndDate = editingItem.end_date
        const newEndDate = formData.end_date

        const { error } = await supabase
          .from("customers")
          .update({
            name: formData.name,
            email: formData.email,
            phone: formData.phone,
            account_id: formData.account_id,
            start_date: formData.start_date,
            end_date: formData.end_date,
            price: Number(formData.price),
            status: formData.status,
            auto_notifications: formData.auto_notifications,
          })
          .eq("id", editingItem.id)

        if (error) throw error

        // If end_date was extended, record it as a renewal (but check for duplicates first)
        if (newEndDate && oldEndDate && new Date(newEndDate) > new Date(oldEndDate)) {
          // Check if a renewal with same customer_id and new_end_date already exists today
          const today = new Date().toISOString().split("T")[0]
          const { data: existingRenewal } = await supabase
            .from("renewals")
            .select("id")
            .eq("customer_id", editingItem.id)
            .eq("new_end_date", newEndDate)
            .gte("created_at", today)
            .limit(1)
          
          // Only insert if no duplicate exists
          if (!existingRenewal || existingRenewal.length === 0) {
            const { error: renewalError } = await supabase.from("renewals").insert({
              customer_id: editingItem.id,
              account_id: formData.account_id || editingItem.account_id,
              old_end_date: oldEndDate,
              new_end_date: newEndDate,
              price: Number(formData.price) || editingItem.price,
            })
            if (renewalError) console.error("Renewal tracking error:", renewalError)
          }
        }

        await afterWrite(() => refreshCustomers([editingItem.id]))
        await fetchMonthlyRenewals().catch((error) => console.error("Error refreshing renewals:", error))
        void refreshStats()
      } else if (modalType === "addAccount" || modalType === "editAccount") {
        const rawActualCost = formData.actual_subscription_cost
        const actualSubscriptionCost = rawActualCost == null || rawActualCost === "" ? null : Number(rawActualCost)
        if (actualSubscriptionCost != null && (!Number.isFinite(actualSubscriptionCost) || actualSubscriptionCost < 0)) {
          throw new Error("تكلفة الاشتراك يجب أن تكون رقمًا موجبًا أو صفرًا")
        }

        const accountData = {
          name: formData.name,
          platform: formData.platform,
          email: formData.email,
          password: formData.password,
          max_slots: Number(formData.max_slots) || 5,
          subscription_period: formData.subscription_period || "monthly",
          expiry_date: formData.expiry_date || null,
          price: formData.price ? Number(formData.price) : 0,
          account_type: formData.account_type?.trim() || null,
          actual_subscription_cost: actualSubscriptionCost,
        }

        if (modalType === "addAccount") {
          const { error } = await supabase.from("accounts").insert(accountData)
          if (error) throw error
        } else {
          const { error } = await supabase.from("accounts").update(accountData).eq("id", editingItem.id)
          if (error) throw error
        }
        await afterWrite(() => refreshAccounts())
      } else if (modalType === "addAdmin") {
        // Create admin via API
        const response = await fetch("/api/admins/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: formData.email,
            password: formData.password,
            full_name: formData.full_name,
            role: formData.role || "admin",
          }),
        })

        if (!response.ok) {
          throw new Error("Failed to create admin")
        }
        await loadData()
      }

      closeModal()
    } catch (error) {
      console.error("Error saving:", error)
      alert("حدث خطأ أثناء الحفظ")
    }
  }

  const handleRenew = async (customerId: string) => {
    try {
      const customer = customers.find((c) => c.id === customerId)
      if (!customer) return

      const currentEnd = new Date(customer.end_date)
      const newEnd = new Date(currentEnd)
      newEnd.setDate(currentEnd.getDate() + 30)

      // Update customer end_date and set status to active
      const { error: updateError } = await supabase
        .from("customers")
        .update({
          end_date: newEnd.toISOString().split("T")[0],
          status: "active",
        })
        .eq("id", customerId)

      if (updateError) throw updateError

      // Create renewal record
      const { error: renewalError } = await supabase.from("renewals").insert({
        customer_id: customerId,
        account_id: customer.account_id,
        old_end_date: currentEnd.toISOString().split("T")[0],
        new_end_date: newEnd.toISOString().split("T")[0],
        price: customer.price,
      })

      if (renewalError) console.error("Renewal tracking error:", renewalError)

      // Send renewal email if auto_notifications is enabled
      if (customer.auto_notifications && customer.email) {
        await fetch("/api/notifications/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customer_id: customerId,
            type: "subscription_renewal",
          }),
        })
      }

      await afterWrite(() => refreshCustomers([customerId]))
      await fetchMonthlyRenewals().catch((error) => console.error("Error refreshing renewals:", error))
      void refreshStats()
      alert("تم التجديد بنجاح")
    } catch (error) {
      console.error("Error renewing:", error)
      alert("حدث خطأ أثناء التجديد")
    }
  }

  const handleDelete = async (type: "customer" | "account" | "admin", id: string) => {
    if (!confirm("هل أنت متأكد من الحذف؟")) return

    try {
      if (type === "admin") {
        // Use API route with service_role_key for admin deletion
        const res = await fetch("/api/admins/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ adminId: id }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || "فشل حذف المدير")
        await loadData()
      } else {
        const table = type === "customer" ? "customers" : "accounts"
        const { error } = await supabase.from(table).delete().eq("id", id)
        if (error) throw error
        if (type === "customer") {
          // Remove the row locally; renewals of that customer are refreshed below
          setCustomers((prev) => prev.filter((customer) => customer.id !== id))
          await fetchMonthlyRenewals().catch((error) => console.error("Error refreshing renewals:", error))
          void refreshStats()
        } else {
          // Deleting an account can cascade to its customers, so re-read everything (in the background)
          await loadData()
        }
      }
    } catch (error) {
      console.error("Error deleting:", error)
      alert("حدث خطأ أثناء الحذف")
    }
  }

  const filteredAccountsForSelect = accounts.filter(a => 
    a.name.toLowerCase().includes(accountSearchInput.toLowerCase()) ||
    a.platform.toLowerCase().includes(accountSearchInput.toLowerCase())
  )

  // Get unique platforms
  const uniquePlatforms = [...new Set(accounts.map(a => a.platform))]

  const handleAdvancedExport = async () => {
    if (!exportOptions.dataTypes.customers && !exportOptions.dataTypes.accounts && !exportOptions.dataTypes.renewals) {
      alert("اختر نوع بيانات واحد على الأقل")
      return
    }

    try {
      const response = await fetch("/api/export/advanced", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(exportOptions),
      })

      if (!response.ok) {
        const error = await response.json()
        throw new Error(error.error || "فشل التصدير")
      }

      const result = await response.json()
      
      if (!result.success || result.data.length === 0) {
        alert("لا توجد بيانات مطابقة للفلاتر المحددة")
        return
      }

      exportToCSV(result.data, "filtered_export")
      setShowExportModal(false)
    } catch (error: any) {
      console.error("[v0] Export error:", error)
      alert(`خطأ في التصدير: ${error.message}`)
    }
  }

  const getFilteredTabData = (tabName: string) => {
    const filters = tabTimeFilters[tabName as keyof typeof tabTimeFilters]
    const startDate = filters?.startDate ? new Date(filters.startDate) : null
    const endDate = filters?.endDate ? new Date(filters.endDate) : null
    if (endDate) endDate.setHours(23, 59, 59, 999)

    let data: any[] = []

    if (tabName === "customers") {
      data = customers.filter(c => {
        if (startDate) {
          const cDate = new Date(c.created_at)
          if (cDate < startDate) return false
        }
        if (endDate) {
          const cDate = new Date(c.created_at)
          if (cDate > endDate) return false
        }
        return true
      })
    } else if (tabName === "renewals") {
      data = monthlyRenewals.filter(r => {
        if (startDate) {
          const rDate = new Date(r.created_at)
          if (rDate < startDate) return false
        }
        if (endDate) {
          const rDate = new Date(r.created_at)
          if (rDate > endDate) return false
        }
        return true
      })
  } else if (tabName === "expired") {
    data = customers.filter(c => {
      if (c.status !== "expired") return false
      if (startDate) {
        const cDate = new Date(c.end_date)
        if (cDate < startDate) return false
      }
      if (endDate) {
        const cDate = new Date(c.end_date)
        if (cDate > endDate) return false
      }
      return true
    })
    } else if (tabName === "accounts") {
      data = accounts.filter(a => {
        if (startDate) {
          const aDate = new Date(a.created_at)
          if (aDate < startDate) return false
        }
        if (endDate) {
          const aDate = new Date(a.created_at)
          if (aDate > endDate) return false
        }
        return true
      })
    } else if (tabName === "expiredAccounts") {
      const now = new Date()
      data = accounts.filter(a => {
        if (!isAccountExpired(a)) return false
        if (startDate) {
          const aDate = new Date(a.created_at)
          if (aDate < startDate) return false
        }
        if (endDate) {
          const aDate = new Date(a.created_at)
          if (aDate > endDate) return false
        }
        return true
      })
    }

    return data
  }

  const handleCustomersTabExport = () => {
    // Get filtered customers based on existing filters
    let filtered = customers

    // Apply account filter
    if (selectedAccountFilter !== "all") {
      filtered = filtered.filter(c => c.account_id === selectedAccountFilter)
    }

    // Apply search term
    if (globalSearchTerm) {
      filtered = filtered.filter(c =>
        c.name.toLowerCase().includes(globalSearchTerm.toLowerCase()) ||
        c.email?.toLowerCase().includes(globalSearchTerm.toLowerCase()) ||
        accounts.find(a => a.id === c.account_id)?.name.toLowerCase().includes(globalSearchTerm.toLowerCase())
      )
    }

    // Apply date range filter
    if (startDateFilter || endDateFilter) {
      const start = startDateFilter ? new Date(startDateFilter) : null
      const end = endDateFilter ? new Date(endDateFilter) : null
      if (end) end.setHours(23, 59, 59, 999)

      filtered = filtered.filter(c => {
        const cStart = new Date(c.start_date)
        const cEnd = new Date(c.end_date)

        if (start && cStart < start) return false
        if (end && cEnd > end) return false
        return true
      })
    }

    // Apply expiring only filter
    if (showExpiringOnly) {
      const today = new Date()
      const sevenDaysLater = new Date()
      sevenDaysLater.setDate(today.getDate() + 7)

      filtered = filtered.filter(c => {
        if (c.status !== "active") return false
        const endDate = new Date(c.end_date)
        return endDate >= today && endDate <= sevenDaysLater
      })
    }

    if (filtered.length === 0) {
      alert("لا توجد بيانات للتصدير")
      return
    }

    exportToCSV(filtered, "customers_filtered_export")
  }

  const handleTabExport = (tabName: string) => {
    const data = getFilteredTabData(tabName)
    
    if (data.length === 0) {
      alert("لا توجد بيانات للتصدير")
      return
    }

    exportToCSV(data, `${tabName}_export`)
  }

  const TimeFilterComponent = ({ tabName, count }: { tabName: string; count: number }) => (
    <div className="flex gap-3 items-end flex-wrap mb-4">
      <div>
        <Label htmlFor={`${tabName}-start`} className="text-sm font-medium">من التاريخ</Label>
        <Input
          id={`${tabName}-start`}
          type="date"
          value={tabTimeFilters[tabName as keyof typeof tabTimeFilters]?.startDate || ""}
          onChange={(e) =>
            setTabTimeFilters({
              ...tabTimeFilters,
              [tabName]: {
                ...tabTimeFilters[tabName as keyof typeof tabTimeFilters],
                startDate: e.target.value,
              },
            })
          }
          className="w-40"
        />
      </div>
      <div>
        <Label htmlFor={`${tabName}-end`} className="text-sm font-medium">إلى التاريخ</Label>
        <Input
          id={`${tabName}-end`}
          type="date"
          value={tabTimeFilters[tabName as keyof typeof tabTimeFilters]?.endDate || ""}
          onChange={(e) =>
            setTabTimeFilters({
              ...tabTimeFilters,
              [tabName]: {
                ...tabTimeFilters[tabName as keyof typeof tabTimeFilters],
                endDate: e.target.value,
              },
            })
          }
          className="w-40"
        />
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          className="flex items-center gap-2 border-green-200 text-green-700 hover:bg-green-50"
          onClick={() => handleTabExport(tabName)}
        >
          <FileDown className="h-4 w-4" />
          تنزيل ({count})
        </Button>
        {(tabTimeFilters[tabName as keyof typeof tabTimeFilters]?.startDate ||
          tabTimeFilters[tabName as keyof typeof tabTimeFilters]?.endDate) && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setTabTimeFilters({
                ...tabTimeFilters,
                [tabName]: { startDate: "", endDate: "" },
              })
            }
          >
            إعادة تعيين
          </Button>
        )}
      </div>
    </div>
  )

  const exportToCSV = (data: any[], filename: string) => {
    if (data.length === 0) {
      alert("لا توجد بيانات للتصدير")
      return
    }

    // Define headers based on data type
    let headers: string[] = []
    let rows: string[][] = []

    // For mixed data (filtered_export), group by type
    if (filename.includes("filtered")) {
      const groupedByType = data.reduce((acc, item) => {
        const type = item.type || "عميل"
        if (!acc[type]) acc[type] = []
        acc[type].push(item)
        return acc
      }, {} as Record<string, any[]>)

      // Build rows dynamically based on what we have
      rows = data.map((item: any) => {
        if (item.type === "حساب") {
          // Account row
          return [
            item.type,
            item.platform || "",
            item.name || "",
            item.email || "",
            item.max_slots?.toString() || "",
            item.subscription_period === "monthly" ? "شهري" : item.subscription_period === "quarterly" ? "3 شهور" : "سنوي",
            item.expiry_date || "",
            item.price?.toString() || "0",
            new Date(item.created_at).toLocaleDateString("ar-EG"),
          ]
        } else if (item.type === "تجديد") {
          // Renewal row
          return [
            item.type,
            item.customers?.name || item.customer_id || "",
            item.accounts?.name || item.account_id || "",
            item.old_end_date || "",
            item.new_end_date || "",
            currentAdmin?.role === "super_admin" ? item.price?.toString() || "0" : "",
            new Date(item.created_at).toLocaleDateString("ar-EG"),
          ]
        } else {
          // Customer row
          return [
            item.type || "عميل",
            item.name || "",
            item.email || "",
            item.phone || "",
            item.start_date || "",
            item.end_date || "",
            currentAdmin?.role === "super_admin" ? item.price?.toString() || "0" : "",
            item.status === "active" ? "نشط" : item.status === "expired" ? "منتهي" : "ملغي",
            new Date(item.created_at).toLocaleDateString("ar-EG"),
          ]
        }
      })

      headers = ["النوع", "الاسم/المنصة", "البيان الثاني", "البيان الثالث", "البيان الرابع", "البيان الخامس", "البيان السادس", "البيان السابع", "التاريخ"]
    } else if (filename.includes("expired")) {
      // Handle expired customers export
      headers = [
        "الاسم",
        "البريد الإلكتروني",
        "الهاتف",
        "تاريخ البداية",
        "تاريخ الانتهاء",
        ...(currentAdmin?.role === "super_admin" ? ["السعر"] : []),
        "تاريخ الإنشاء",
      ]
      rows = data.map((item: Customer) => [
        item.name,
        item.email || "",
        item.phone || "",
        item.start_date,
        item.end_date,
        ...(currentAdmin?.role === "super_admin" ? [item.price?.toString() || "0"] : []),
        new Date(item.created_at).toLocaleDateString("ar-EG"),
      ])
    } else if (filename.includes("renewals")) {
      // Handle renewals export
      headers = [
        "اسم المشترك",
        "المنصة",
        "تاريخ الانتهاء القديم",
        "تاريخ الانتهاء الجدي����",
        "السعر",
        "تاريخ التجديد",
      ]
      rows = data.map((item: any) => [
        item.customers?.name || "",
        item.accounts?.name || "",
        item.old_end_date || "",
        item.new_end_date || "",
        item.price?.toString() || "0",
        new Date(item.created_at).toLocaleDateString("ar-EG"),
      ])
    } else if (filename.includes("accounts")) {
      // Handle accounts export
      headers = [
        "المنصة",
        "الاسم",
        "البريد الإلكتروني",
        "عدد المواقع",
        "نوع الاشتراك",
        "تاريخ الانتهاء",
        "السعر",
        "تاريخ الإنشاء",
      ]
      rows = data.map((item: any) => [
        item.platform || "",
        item.name || "",
        item.email || "",
        item.max_slots?.toString() || "0",
        item.subscription_period === "monthly" ? "شهري" : item.subscription_period === "quarterly" ? "3 شهور" : "سنوي",
        item.expiry_date || "",
        item.price?.toString() || "0",
        new Date(item.created_at).toLocaleDateString("ar-EG"),
      ])
    } else if (filename.includes("subscribers")) {
      headers = [
        "الاسم",
        "البريد الإلكتروني",
        "الهاتف",
        "تاريخ البداية",
        "تاريخ الانتهاء",
        ...(currentAdmin?.role === "super_admin" ? ["السعر"] : []),
        "الحالة",
        "تاريخ الإنشاء",
      ]
      rows = data.map((item: Customer) => [
        item.name,
        item.email || "",
        item.phone || "",
        item.start_date,
        item.end_date,
        ...(currentAdmin?.role === "super_admin" ? [item.price?.toString() || "0"] : []),
        item.status === "active" ? "نشط" : item.status === "expired" ? "منتهي" : "ملغي",
        new Date(item.created_at).toLocaleDateString("ar-EG"),
      ])
    }

    // Create CSV content with BOM for proper Arabic encoding
    const BOM = "\uFEFF"
    const csvContent = BOM + [headers.join(","), ...rows.map((row) => row.join(","))].join("\n")

    // Create blob and download
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
    const link = document.createElement("a")
    const url = URL.createObjectURL(blob)
    link.setAttribute("href", url)
    link.setAttribute("download", `${filename}_${new Date().toISOString().split("T")[0]}.csv`)
    link.style.visibility = "hidden"
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  const totalSubscribers = overview ? Number(overview.total_subscribers) : customers.length
  const activeSubscriptions = overview ? Number(overview.active_subscriptions) : customers.filter((c) => c.status === "active").length
  const totalAccounts = accounts.length

  const currentMonth = new Date().toISOString().slice(0, 7)
  const today = new Date()
  const currentMonthData = monthlyStats.find((stat: any) => stat.month === currentMonth)
  
  // Use the API metric shared with the Performance tab.
  // It is based on created_at, so renewals are not counted as new subscriptions.
  const monthlyNewSubscriptions = currentMonthData?.newSubscriptions || 0
  
  const monthlyExpired = overview
    ? Number(overview.expired_subscriptions)
    : customers.filter((c) => {
        return c.status === "expired"
      }).length
  
  // Get renewals from API data (since renewals table is separate)
  const monthlyRenewalsCount = currentMonthData?.renewals || 0
  
  // Calculate actual monthly income (new subscriptions + renewals this month).
  // A renewal updates start_date, so new subscriptions must use created_at.
  const isSuperAdmin = currentAdmin?.role === "super_admin"
  const newSubscriptionsRevenue = isSuperAdmin
    ? overview
      ? Number(overview.new_subscriptions_revenue) || 0
      : customers
          .filter((c) => c.created_at && c.created_at.startsWith(currentMonth))
          .reduce((sum, c) => sum + (c.price || 0), 0)
    : 0

  const renewalsRevenue = isSuperAdmin
    ? monthlyRenewals.reduce((sum, renewal) => sum + (renewal.price || 0), 0)
    : 0

  const calculatedMonthlyIncome = isSuperAdmin ? newSubscriptionsRevenue + renewalsRevenue : 0

  const chartConfig = {
    newSubscriptions: { label: "اشتراكات جديدة", color: "var(--chart-1)" },
    renewals: { label: "تجديدات", color: "var(--chart-2)" },
    revenue: { label: "الإيرادات", color: "var(--chart-3)" },
  } satisfies ChartConfig

  const chartData = monthlyStats.slice(-6).map((stat: any) => ({
    month: new Date(`${stat.month}-01`).toLocaleDateString("ar-EG-u-ca-gregory", { month: "short" }),
    newSubscriptions: stat.newSubscriptions || 0,
    renewals: stat.renewals || 0,
    revenue: (stat.newRevenue || 0) + (stat.renewalRevenue || 0),
  }))

  const filteredCustomers = customers.filter((customer) => {
    const matchesSearch =
      customer.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      customer.email?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      customer.phone?.includes(searchTerm)

    let matchesAccount = true
    if (selectedAccountFilter !== "all") {
      matchesAccount = customer.account_id === selectedAccountFilter
    }

    let matchesDateRange = true
    if (startDateFilter || endDateFilter) {
      const customerStartDate = new Date(customer.start_date)
      const customerEndDate = new Date(customer.end_date)

      if (startDateFilter) {
        const filterStart = new Date(startDateFilter)
        matchesDateRange = customerStartDate >= filterStart && matchesDateRange
      }

      if (endDateFilter) {
        const filterEnd = new Date(endDateFilter)
        matchesDateRange = customerEndDate <= filterEnd && matchesDateRange
      }
    }

    // Filter for expiring soon (within 7 days)
    let matchesExpiring = true
    if (showExpiringOnly) {
      const daysRemaining = Math.ceil(
        (new Date(customer.end_date).getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24)
      )
      matchesExpiring = daysRemaining >= 0 && daysRemaining <= 7
    }

    return matchesSearch && matchesAccount && matchesDateRange && matchesExpiring
  })

  const activeCustomers = filteredCustomers.filter((c) => c.status !== "expired")
  // Database-side page when available, otherwise the in-browser list
  const subscribersTotal = rpcAvailable ? customersPage.total : activeCustomers.length
  const totalSubscriberPages = Math.ceil(subscribersTotal / pageSize)
  const paginatedCustomers = rpcAvailable
    ? customersPage.rows
    : activeCustomers.slice((subscriberPage - 1) * pageSize, subscriberPage * pageSize)

  // Reset pagination when search term changes
  useEffect(() => {
    setSubscriberPage(1)
  }, [searchTerm, selectedAccountFilter, startDateFilter, endDateFilter])

  const totalAccountPages = Math.ceil(
    accounts
      .filter((a) =>
        accountSearchTerm
          ? a.name.toLowerCase().includes(accountSearchTerm.toLowerCase()) ||
            a.platform.toLowerCase().includes(accountSearchTerm.toLowerCase())
          : true
      )
      .filter((a) => activeTab === "accounts" || (isAccountExpired(a))).length / pageSize
  )
  
  const filteredAccountsList = accounts
    .filter((a) =>
      accountSearchTerm
        ? a.name.toLowerCase().includes(accountSearchTerm.toLowerCase()) ||
          a.platform.toLowerCase().includes(accountSearchTerm.toLowerCase())
        : true
    )
    .filter((a) => activeTab === "accounts" || (isAccountExpired(a)))
  
  const paginatedAccounts = filteredAccountsList.slice((accountPage - 1) * pageSize, accountPage * pageSize)

  // Accounts tab: numbers and subscribers for the visible page only, computed inside the database
  const visibleAccountIds = paginatedAccounts.map((account) => account.id).join(",")
  useEffect(() => {
    if (!supabase || activeTab !== "accounts" || !visibleAccountIds) return
    let cancelled = false
    ;(async () => {
      const { data, error } = await supabase.rpc("account_details", { p_ids: visibleAccountIds.split(",") })
      if (cancelled) return
      if (error || !data) {
        console.error("account_details failed, using the in-browser list:", error)
        setAccountDetailsFailed(true)
      } else {
        setAccountDetailsFailed(false)
        setAccountDetails((previous) => ({ ...previous, ...data }))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [supabase, activeTab, visibleAccountIds, dataVersion])

  // Products & prices tab: active subscribers of every account, counted by the database
  const [allActiveCounts, setAllActiveCounts] = useState<Record<string, number> | null>(null)
  const allAccountIds = accounts.map((a) => a.id).join(",")
  useEffect(() => {
    if (!supabase || activeTab !== "productsPrices" || !allAccountIds) return
    let cancelled = false
    ;(async () => {
      const { data, error } = await supabase.rpc("account_active_counts", { p_ids: allAccountIds.split(",") })
      if (cancelled) return
      if (error || !data) {
        console.error("account_active_counts failed, using the in-browser list:", error)
        if (customersReady) {
          const local: Record<string, number> = {}
          for (const c of customers) if (c.account_id && c.status === "active") local[c.account_id] = (local[c.account_id] ?? 0) + 1
          setAllActiveCounts(local)
        }
      } else setAllActiveCounts(data)
    })()
    return () => {
      cancelled = true
    }
  }, [supabase, activeTab, allAccountIds, dataVersion, customersReady]) // eslint-disable-line react-hooks/exhaustive-deps

  // Expired accounts tab: active subscriber count per expired account, computed by the database
  const expiredAccountIds = accounts.filter((a) => isAccountExpired(a)).map((a) => a.id).join(",")
  useEffect(() => {
    if (!supabase || activeTab !== "expiredAccounts" || !expiredAccountIds) return
    let cancelled = false
    ;(async () => {
      const { data, error } = await supabase.rpc("account_active_counts", { p_ids: expiredAccountIds.split(",") })
      if (cancelled) return
      if (error || !data) console.error("account_active_counts failed, using the in-browser list:", error)
      else setExpiredAccountCounts(data)
    })()
    return () => {
      cancelled = true
    }
  }, [supabase, activeTab, expiredAccountIds, dataVersion])


  // Reset pagination for accounts when search term changes
  useEffect(() => {
    setAccountPage(1)
  }, [accountSearchTerm])

  // Expired customers pagination
  const filteredExpiredCustomers = getFilteredTabData("expired")
    .filter((c) =>
      searchTerm
        ?           c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
          c.email?.toLowerCase().includes(searchTerm.toLowerCase()) ||
          c.phone?.toLowerCase().includes(searchTerm.toLowerCase())
        : true
    )
  
  const expiredViaDb = expiredRpcOk
  const expiredTotal = expiredViaDb ? (expiredData?.total ?? 0) : filteredExpiredCustomers.length
  const totalExpiredPages = Math.ceil(expiredTotal / pageSize)
  const paginatedExpiredCustomers = expiredViaDb
    ? (expiredData?.rows ?? [])
    : filteredExpiredCustomers.slice((expiredPage - 1) * pageSize, expiredPage * pageSize)

  // Expired tab: search, date filter and paging are done inside the database
  useEffect(() => {
    if (!supabase || !expiredRpcOk || activeTab !== "expired") return
    let cancelled = false
    const timer = setTimeout(async () => {
      const { data, error } = await supabase.rpc("expired_page", {
        p_search: searchTerm,
        p_start: tabTimeFilters.expired.startDate || null,
        p_end: tabTimeFilters.expired.endDate || null,
        p_limit: pageSize,
        p_offset: (expiredPage - 1) * pageSize,
      })
      if (cancelled) return
      if (error || !data) {
        console.error("expired_page failed, using the in-browser list:", error)
        setExpiredRpcOk(false)
      } else {
        setExpiredData(data)
      }
    }, searchTerm ? 300 : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [supabase, expiredRpcOk, activeTab, searchTerm, tabTimeFilters.expired.startDate, tabTimeFilters.expired.endDate, expiredPage, dataVersion])

  // Reset pagination for expired when filters change
  useEffect(() => {
    setExpiredPage(1)
  }, [searchTerm, tabTimeFilters])

  const getDaysRemaining = (endDate: string) => {
    const today = new Date()
    const end = new Date(endDate)
    const diff = Math.ceil((end.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
    return diff
  }

  const getStatusColor = (endDate: string, status: string) => {
    if (status === "expired") return "bg-red-100 text-red-700 border-red-300"
    const days = getDaysRemaining(endDate)
    if (days <= 3) return "bg-orange-100 text-orange-700 border-orange-300"
    if (days <= 7) return "bg-yellow-100 text-yellow-700 border-yellow-300"
    return "bg-green-100 text-green-700 border-green-300"
  }

  const accountsExpiringSoon = accounts.filter((account) => {
    if (!account.expiry_date) return false
    const days = getDaysRemaining(account.expiry_date)
    return days >= 0 && days <= 7
  })

  const customersExpiringSoon: Customer[] = overview
    ? (overview.expiring as Customer[])
    : customers
        .filter((customer) => {
          if (customer.status !== "active") return false
          const days = getDaysRemaining(customer.end_date)
          return days >= 0 && days <= 7
        })
        .sort((a, b) => {
          // Sort by days remaining (ascending)
          return getDaysRemaining(a.end_date) - getDaysRemaining(b.end_date)
        })
  const expiringTotal = overview ? Number(overview.expiring_total) : customersExpiringSoon.length

  const expiredCustomers = customers.filter((c) => c.status === "expired")

  const formatDate = (dateString: string) => {
    const date = new Date(dateString)
    return date.toLocaleDateString("en-GB", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
  }

  const formatDateArabic = (dateString: string) => {
    const date = new Date(dateString)
    return date.toLocaleDateString("ar-EG-u-ca-gregory", {
      year: "numeric",
      month: "long",
      day: "numeric",
      calendar: "gregory",
    })
  }

  const getSubscriptionDuration = (startDate: string, endDate: string) => {
    const start = new Date(startDate)
    const end = new Date(endDate)
    const durationInDays = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24))
    return durationInDays > 0 ? durationInDays : 0
  }

  const getAccountCustomers = (accountId: string) => {
    return customers.filter((c) => c.account_id === accountId && c.status === "active")
  }

  // Global search results
  const globalSearchResults = globalSearchTerm
    ? [
        // Active Customers
        ...customers
          .filter(
            (c) =>
              (c.status !== "expired" && (!c.end_date || new Date(c.end_date) >= new Date())) &&
              (c.name.toLowerCase().includes(globalSearchTerm.toLowerCase()) ||
                c.email?.toLowerCase().includes(globalSearchTerm.toLowerCase()))
          )
          .map((c) => ({ ...c, _type: "customer" })),
        // Expired Customers
        ...customers
          .filter(
            (c) =>
              (c.status === "expired" || (c.end_date && new Date(c.end_date) < new Date())) &&
              (c.name.toLowerCase().includes(globalSearchTerm.toLowerCase()) ||
                c.email?.toLowerCase().includes(globalSearchTerm.toLowerCase()))
          )
          .map((c) => ({ ...c, _type: "expiredCustomer" })),
        // Active Accounts
        ...accounts
          .filter(
            (a) =>
              !isAccountExpired(a) &&
              (a.name.toLowerCase().includes(globalSearchTerm.toLowerCase()) ||
                a.platform.toLowerCase().includes(globalSearchTerm.toLowerCase()) ||
                a.email?.toLowerCase().includes(globalSearchTerm.toLowerCase()))
          )
          .map((a) => ({ ...a, _type: "account" })),
        // Expired Accounts
        ...accounts
          .filter(
            (a) =>
              isAccountExpired(a) &&
              (a.name.toLowerCase().includes(globalSearchTerm.toLowerCase()) ||
                a.platform.toLowerCase().includes(globalSearchTerm.toLowerCase()) ||
                a.email?.toLowerCase().includes(globalSearchTerm.toLowerCase()))
          )
          .map((a) => ({ ...a, _type: "expiredAccount" })),
      ]
    : []

  const setAccountManuallyExpired = async (account: Account, expired: boolean) => {
    if (!supabase) return
    const question = expired
      ? `تحويل الحساب «${account.name}» إلى منتهي؟`
      : `إعادة تفعيل الحساب «${account.name}»؟ (سيعود حسب تاريخ الانتهاء)`
    if (!confirm(question)) return
    const { error } = await supabase.from("accounts").update({ manually_expired: expired }).eq("id", account.id)
    if (error) {
      console.error("Error updating account status:", error)
      alert("تعذّر تحديث حالة الحساب. تأكد من تنفيذ ملف scripts/010_account_manual_expired.sql على قاعدة البيانات.")
      return
    }
    await afterWrite(() => refreshAccounts())
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="text-center">
          <div className="mx-auto size-10 animate-spin rounded-full border-2 border-slate-200 border-t-emerald-700"></div>
          <p className="mt-4 text-gray-600">جاري التحميل...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#f5f7f8] text-slate-900" dir="rtl">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 shadow-sm shadow-slate-900/[0.02] backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-700 text-white shadow-lg shadow-emerald-900/15">
              <Users className="size-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold tracking-tight text-slate-900 sm:text-xl">لوحة التحكم</h1>
              <p className="mt-0.5 truncate text-xs text-slate-500">مرحباً، {currentAdmin?.full_name}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 sm:inline-flex">نظام الإدارة</span>
            <Button onClick={handleLogout} variant="outline" className="flex items-center gap-2 rounded-xl border-slate-200 text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700">
              <LogOut className="size-4" />
              <span className="hidden sm:inline">تسجيل الخروج</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        {loadError && (
          <div className="mb-6 flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 p-4 sm:flex-row sm:items-center sm:justify-between" role="alert">
            <p className="text-sm font-medium text-red-700">تعذر تحميل البيانات من الخادم (قد يكون بطيئًا أو متوقفًا). البيانات المعروضة قد تكون ناقصة.</p>
            <Button variant="outline" className="border-red-300 text-red-700" onClick={() => void loadData(currentAdmin?.role)}>
              إعادة المحاولة
            </Button>
          </div>
        )}
        {expiringTotal > 0 && (
          <div className="mb-6 sm:mb-8">
            <Card className="bg-gradient-to-r from-red-50 via-orange-50 to-yellow-50 border-red-300 shadow-xl">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-red-700 text-lg sm:text-xl">
                  <AlertCircle className="h-6 w-6 animate-pulse" />
                  مشتركون موشكون على الانتهاء ({expiringTotal})
                </CardTitle>
                <p className="text-sm text-red-600 mt-1">المشتركون التالية اشتراكاتهم باقي عليها أقل من 7 أيام</p>
              </CardHeader>
              <CardContent>
                <div className="space-y-3 max-h-96 overflow-y-auto">
                  {customersExpiringSoon.slice(0, 10).map((customer) => {
                    const days = getDaysRemaining(customer.end_date)
                    const account = accounts.find((a) => a.id === customer.account_id)
                    return (
                      <div
                        key={customer.id}
                        className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-white p-4 rounded-lg border-2 border-red-200 hover:border-red-300 transition-all"
                      >
                        <div className="flex-1 w-full sm:w-auto">
                          <div className="flex items-start gap-2 mb-1">
                            <p className="font-bold text-gray-800 text-base">{customer.name}</p>
                            {days <= 3 && (
                              <span className="bg-red-500 text-white px-2 py-0.5 rounded-full text-xs font-bold animate-pulse">
                                عاجل
                              </span>
                            )}
                          </div>
                          <p className="text-sm text-gray-600">{customer.email || customer.phone}</p>
                          <div className="flex flex-wrap items-center gap-2 mt-2">
                            {account && (
                              <span className="bg-indigo-100 text-indigo-700 px-2 py-1 rounded-full text-xs">
                                {account.platform}
                              </span>
                            )}
                            <span
                              className={`px-3 py-1 rounded-full text-xs font-bold ${
                                days <= 3
                                  ? "bg-red-100 text-red-700"
                                  : days <= 7
                                    ? "bg-orange-100 text-orange-700"
                                    : "bg-yellow-100 text-yellow-700"
                              }`}
                            >
                              {days === 0 ? "ينتهي اليوم" : days === 1 ? "ينتهي غداً" : `متبقي ${days} أيام`}
                            </span>
                            <span className="text-xs text-gray-500">ينتهي: {formatDateArabic(customer.end_date)}</span>
                          </div>
                        </div>
                        <div className="flex gap-2 w-full sm:w-auto">
                          <Button
                            size="sm"
                            className="bg-green-600 hover:bg-green-700 text-white flex-1 sm:flex-none"
                            onClick={() => openModal("renewCustomer", customer)}
                          >
                            <CheckCircle className="h-4 w-4 ml-1" />
                            تجديد
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="flex-1 sm:flex-none bg-transparent"
                            onClick={() => openModal("editCustomer", customer)}
                          >
                            <Pencil className="h-4 w-4 ml-1" />
                            تعديل
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                  {expiringTotal > 10 && (
                    <p className="text-center text-sm text-gray-600 py-2 bg-gray-50 rounded-lg">
                      و {expiringTotal - 10} مشتركين آخرين موشكون على الانتهاء
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Statistics Cards */}
        <div className="mb-6 grid grid-cols-1 gap-4 sm:mb-8 sm:grid-cols-2 sm:gap-5 xl:grid-cols-4">
          {/* Monthly Income Widget - Super Admin Only */}
          {currentAdmin?.role === "super_admin" && (
            <Card className="rounded-2xl border-slate-200 bg-white shadow-sm transition-shadow hover:shadow-md">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm font-medium text-slate-500 sm:text-base">
                  <DollarSign className="h-5 w-5" />
                  إجمالي الدخل الشهري
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">{calculatedMonthlyIncome.toLocaleString()} ج.م</p>
              </CardContent>
            </Card>
          )}

          <Card className="rounded-2xl border-slate-200 bg-white shadow-sm transition-shadow hover:shadow-md">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-medium text-slate-500 sm:text-base">
                <Users className="h-5 w-5" />
                إجمالي المشتركين
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">{totalSubscribers}</p>
              <p className="mt-1 text-xs text-slate-500 sm:text-sm">نشط: {activeSubscriptions}</p>
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-slate-200 bg-white shadow-sm transition-shadow hover:shadow-md">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-medium text-slate-500 sm:text-base">
                <CreditCard className="h-5 w-5" />
                إجمالي الحسابات
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">{totalAccounts}</p>
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-slate-200 bg-white shadow-sm transition-shadow hover:shadow-md">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-medium text-slate-500 sm:text-base">
                <AlertCircle className="h-5 w-5" />
                ح��ابات موشكة على الانتهاء
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">{accountsExpiringSoon.length}</p>
              <p className="mt-1 text-xs text-slate-500 sm:text-sm">خلال 7 أيام</p>
            </CardContent>
          </Card>
        </div>

        {/* Monthly Summary */}
        <Card className="mb-6 rounded-2xl border-slate-200 shadow-sm sm:mb-8">
          <CardHeader className="border-b border-slate-100 bg-white">
            <CardTitle className="flex items-center gap-2 text-lg sm:text-xl">
              <TrendingUp className="h-5 w-5 text-emerald-700 sm:h-6 sm:w-6" />
              ملخص إحصائيات الشهر الحالي
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 sm:p-6">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
                <div className="flex items-center gap-3 mb-2">
                  <CheckCircle className="h-5 w-5 text-green-600" />
                  <p className="text-sm sm:text-base text-gray-700 font-medium">اشتراكات جديدة</p>
                </div>
                <p className="text-2xl sm:text-3xl font-bold text-green-600">{monthlyNewSubscriptions}</p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
                <div className="flex items-center gap-3 mb-2">
                  <TrendingUp className="h-5 w-5 text-blue-600" />
                  <p className="text-sm sm:text-base text-gray-700 font-medium">تجديدات</p>
                </div>
                <p className="text-2xl sm:text-3xl font-bold text-blue-600">{monthlyRenewalsCount}</p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
                <div className="flex items-center gap-3 mb-2">
                  <XCircle className="h-5 w-5 text-red-600" />
                  <p className="text-sm sm:text-base text-gray-700 font-medium">اشتراكات منتهية</p>
                </div>
                <p className="text-2xl sm:text-3xl font-bold text-red-600">{monthlyExpired}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Global Search */}
        <Card className="mb-6 rounded-2xl border-slate-200 bg-white shadow-sm sm:mb-8">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-lg sm:text-xl">
              <Search className="h-5 w-5 sm:h-6 sm:w-6 text-indigo-600" />
              بحث عام
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-4">
              <Input
                placeholder="ابحث بالاسم أو البريد الإلكتروني أو اسم الحساب..."
                value={globalSearchTerm}
                onChange={(e) => setGlobalSearchTerm(e.target.value)}
                className="h-11 rounded-xl border-slate-200 bg-slate-50 focus-visible:bg-white"
              />
              
              {/* Search Results */}
              {globalSearchTerm && globalSearchResults.length > 0 && (
                <div className="border-t pt-4">
                  <div className="text-sm text-gray-600 mb-3">
                    النتائج: <span className="font-bold text-indigo-600">{globalSearchResults.length}</span> نتيجة
                  </div>
                  <div className="space-y-3 max-h-96 overflow-y-auto">
                    {globalSearchResults.map((result, idx) => {
                      const type = result._type
                      const isCustomer = type === "customer" || type === "expiredCustomer"
                      const isAccount = type === "account" || type === "expiredAccount"
                      const isExpired = type === "expiredCustomer" || type === "expiredAccount"
                      
                      let bgColor = ""
                      let borderColor = ""
                      let icon = null
                      let typeLabel = ""
                      
                      if (type === "customer") {
                        bgColor = "bg-blue-50"
                        borderColor = "border-blue-400"
                        icon = <UserPlus className="h-4 w-4 text-blue-600" />
                        typeLabel = "مشترك نشط"
                      } else if (type === "expiredCustomer") {
                        bgColor = "bg-red-50"
                        borderColor = "border-red-400"
                        icon = <UserPlus className="h-4 w-4 text-red-600" />
                        typeLabel = "مشترك منتهي"
                      } else if (type === "account") {
                        bgColor = "bg-green-50"
                        borderColor = "border-green-400"
                        icon = <CreditCard className="h-4 w-4 text-green-600" />
                        typeLabel = "حساب نشط"
                      } else if (type === "expiredAccount") {
                        bgColor = "bg-orange-50"
                        borderColor = "border-orange-400"
                        icon = <CreditCard className="h-4 w-4 text-orange-600" />
                        typeLabel = "حساب منتهي"
                      }
                      
                      return (
                        <div
                          key={`${type}-${idx}`}
                          className={`p-3 rounded-lg border-l-4 ${bgColor} ${borderColor}`}
                        >
                          <div className="flex justify-between items-start gap-2">
                            <div className="flex-1">
                              <div className="flex items-center gap-2 mb-1">
                                {icon}
                                <p className="font-semibold text-sm">
                                  {result.name}
                                </p>
                                <span className={`text-xs px-2 py-1 rounded bg-white ${
                                  isExpired ? "text-red-600 font-semibold" : "text-gray-600"
                                }`}>
                                  {typeLabel}
                                </span>
                              </div>
                              <p className="text-xs text-gray-600">
                                {isCustomer ? result.email : "platform" in result ? result.platform : ""}
                              </p>
                              {isAccount && (
                                <p className="text-xs text-gray-500 mt-1">
                                  السعر: <span className="font-semibold text-indigo-600">{result.price || "غير محدد"} ج.م</span>
                                </p>
                              )}
                            </div>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                if (type === "customer") {
                                  setActiveTab("customers")
                                  setSearchTerm(result.name)
                                  setSubscriberPage(1)
                                } else if (type === "expiredCustomer") {
                                  setActiveTab("expired")
                                  setSearchTerm(result.name)
                                  setSubscriberPage(1)
                                } else if (type === "account") {
                                  setActiveTab("accounts")
                                  setAccountSearchTerm(result.name)
                                  setAccountPage(1)
                                } else if (type === "expiredAccount") {
                                  setActiveTab("expiredAccounts")
                                  setAccountSearchTerm(result.name)
                                  setAccountPage(1)
                                }
                                setSelectedAccountFilter("all")
                                setStartDateFilter("")
                                setEndDateFilter("")
                                setGlobalSearchTerm("")
                              }}
                              className="text-indigo-600 hover:bg-indigo-100"
                            >
                              <ChevronLeft className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
              
              {globalSearchTerm && !customersReady && (
                <p className="text-center text-sm text-slate-500">جارٍ تحميل بيانات البحث، حاول بعد لحظات...</p>
              )}
              {globalSearchTerm && customersReady && globalSearchResults.length === 0 && (
                <div className="text-center py-6">
                  <Search className="h-8 w-8 text-gray-300 mx-auto mb-2" />
                  <p className="text-gray-500 text-sm">لم يتم العثور على نتائج</p>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Tabs */}
        <div className="mb-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-3 sm:px-4">
            <nav aria-label="التنقل الرئيسي" className="flex min-w-0 gap-1 overflow-x-auto py-2">
              {/* Modified tabs to include a subscribers tab and integrated existing tabs */}
              {[
                { id: "overview", label: "نظرة عامة", icon: Users },
                { id: "customers", label: "المشتركين", icon: UserPlus },
                { id: "renewals", label: "تجديدات الشهر", icon: RefreshCw },
                { id: "expired", label: "الاشتراكات المنتهية", icon: XCircle },
                { id: "accounts", label: "الحسابات", icon: CreditCard },
                { id: "reports", label: "التقرير اليومي", icon: Calendar },
                { id: "customerProfile", label: "ملف العميل", icon: Users },
                { id: "expiredAccounts", label: "الحسابات المنتهية", icon: XCircle },
                ...(currentAdmin?.role === "super_admin"
                  ? [
                      { id: "productsPrices", label: "المنتجات والأسعار", icon: CreditCard },
                      { id: "performance", label: "إحصائيات الأداء", icon: TrendingUp },
                      { id: "admins", label: "المدراء", icon: ShieldCheck },
                    ]
                  : []),
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
                    activeTab === tab.id ? "bg-emerald-800 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  <tab.icon className="h-4 w-4" />
                  {tab.label}
                </button>
              ))}
            </nav>

            {currentAdmin?.role === "super_admin" && (
              <div className="flex gap-2 p-2">
                {/* Advanced Export Button - Super Admin Only */}
                {currentAdmin?.role === "super_admin" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="hidden sm:flex items-center gap-2 border-green-200 text-green-700 hover:bg-green-50 bg-transparent"
                    onClick={handleOpenExportModal}
                  >
                    <FileDown className="h-4 w-4" />
                    تنزيل بيانات متقدمة
                  </Button>
                )}
              </div>
            )}
          </div>

          <div className="p-4 sm:p-6">
            {!customersReady &&
              (["renewals", "expired", "reports", "customerProfile", "accounts", "expiredAccounts", "productsPrices"].includes(activeTab) ||
                (activeTab === "customers" && !rpcAvailable)) && (
                <div className="flex h-48 flex-col items-center justify-center gap-3 text-center">
                  <div className="size-8 animate-spin rounded-full border-2 border-slate-200 border-t-emerald-700" />
                  <p className="text-sm text-slate-600">
                    {loadError ? "تعذر تحميل بيانات المشتركين، استخدم زر إعادة المحاولة أعلاه." : "جارٍ تحميل بيانات المشتركين..."}
                  </p>
                </div>
              )}
            {/* Overview Tab */}
            {activeTab === "overview" && (
              <div className="space-y-6">
                <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">نظرة عامة</h2>
                    <p className="mt-1 text-sm text-slate-500">ملخص سريع لأداء الاشتراكات والحسابات</p>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 w-full sm:w-auto">
                    <Button
                      onClick={() => openModal("addCustomer")}
                      className="w-full rounded-xl bg-emerald-800 text-white hover:bg-emerald-900 sm:w-auto"
                    >
                      <UserPlus className="h-4 w-4 ml-2" />
                      إضافة مشترك
                    </Button>
                    <Button
                      onClick={() => openModal("addAccount")}
                      className="w-full rounded-xl bg-slate-900 text-white hover:bg-slate-800 sm:w-auto"
                    >
                      <Plus className="h-4 w-4 ml-2" />
                      إضافة حساب
                    </Button>
                  </div>
                </div>

                <div className={cn("grid gap-4", currentAdmin?.role === "super_admin" && "lg:grid-cols-[1.4fr_1fr]")}>
                  <Card className="overflow-hidden rounded-2xl border-slate-200 bg-white shadow-sm">
                    <CardHeader className="border-b border-slate-100 bg-white pb-4">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <CardTitle className="text-base sm:text-lg">نشاط الاشتراكات</CardTitle>
                          <p className="mt-1 text-xs text-muted-foreground">آخر ستة أشهر</p>
                        </div>
                        <TrendingUp className="h-5 w-5 text-emerald-700" />
                      </div>
                    </CardHeader>
                    <CardContent className="pt-5">
                      {chartData.length > 0 ? (
                        <ChartContainer config={chartConfig} className="h-[250px] w-full">
                          <BarChart accessibilityLayer data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                            <CartesianGrid vertical={false} strokeDasharray="4 4" />
                            <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} />
                            <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={28} />
                            <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
                            <Bar dataKey="newSubscriptions" fill="var(--color-newSubscriptions)" radius={[4, 4, 0, 0]} />
                            <Bar dataKey="renewals" fill="var(--color-renewals)" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ChartContainer>
                      ) : (
                        <div className="flex h-[250px] items-center justify-center text-sm text-muted-foreground">لا توجد بيانات كافية بعد</div>
                      )}
                    </CardContent>
                  </Card>

                  {currentAdmin?.role === "super_admin" && (
                    <Card className="overflow-hidden rounded-2xl border-slate-200 bg-white shadow-sm">
                      <CardHeader className="border-b border-slate-100 bg-white pb-4">
                        <CardTitle className="text-base sm:text-lg">الإيرادات الشهرية</CardTitle>
                        <p className="mt-1 text-xs text-muted-foreground">مقارنة سريعة للإيرادات</p>
                      </CardHeader>
                      <CardContent className="pt-5">
                        {chartData.length > 0 ? (
                          <ChartContainer config={chartConfig} className="h-[250px] w-full">
                            <BarChart accessibilityLayer data={chartData} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                              <CartesianGrid vertical={false} strokeDasharray="4 4" />
                              <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} />
                              <YAxis tickLine={false} axisLine={false} width={44} tickFormatter={(value) => `${value}`} />
                              <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
                              <Bar dataKey="revenue" fill="var(--color-revenue)" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ChartContainer>
                        ) : (
                          <div className="flex h-[250px] items-center justify-center text-sm text-muted-foreground">لا توجد بيانات كافية بعد</div>
                        )}
                      </CardContent>
                    </Card>
                  )}
                </div>

                {accountsExpiringSoon.length > 0 && (
                  <Card className="bg-gradient-to-r from-orange-50 to-red-50 border-orange-200">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-orange-700">
                        <AlertCircle className="h-5 w-5" />
                        حسابات موشكة على الانتهاء
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-3">
                        {accountsExpiringSoon.map((account) => {
                          const days = getDaysRemaining(account.expiry_date!)
                          const accountCustomers = getAccountCustomers(account.id)
                          return (
                            <div
                              key={account.id}
                              className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-white p-4 rounded-lg border-2 border-orange-300"
                            >
                              <div className="flex-1 w-full sm:w-auto">
                                <p className="font-bold text-gray-800 text-base sm:text-lg">{account.platform}</p>
                                <p className="text-sm text-gray-600">{account.name}</p>
                                <div className="flex flex-wrap items-center gap-2 mt-2">
                                  <span className="bg-orange-100 text-orange-700 px-3 py-1 rounded-full text-xs font-medium">
                                    متبقي {days} يوم
                                  </span>
                                  <span className="bg-blue-100 text-blue-700 px-3 py-1 rounded-full text-xs font-medium">
                                    {accountCustomers.length} / {account.max_slots} مشترك
                                  </span>
                                </div>
                              </div>
                              <div className="text-left w-full sm:w-auto">
                                <p className="text-xs text-gray-500">تاريخ الانتهاء</p>
                                <p className="font-semibold text-orange-700 text-sm">
                                  {formatDate(account.expiry_date!)}
                                </p>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </CardContent>
                  </Card>
                )}

                {/* Recent Customers */}
                <Card>
                  <CardHeader>
                    <CardTitle>آخر المشتركين</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="overflow-x-auto">
                      <div className="space-y-3 min-w-max sm:min-w-0">
                        {customers.slice(0, 5).map((customer) => {
                          const account = accounts.find((a) => a.id === customer.account_id)
                          const days = getDaysRemaining(customer.end_date)
                          return (
                            <div
                              key={customer.id}
                              className={`flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 p-4 rounded-lg border-2 ${getStatusColor(
                                customer.end_date,
                                customer.status,
                              )}`}
                            >
                              <div className="flex-1">
                                <p className="font-bold text-base sm:text-lg">{customer.name}</p>
                                <p className="text-sm text-gray-600">{account?.platform}</p>
                                <div className="flex flex-wrap items-center gap-2 mt-2">
                                  <span className="text-xs bg-white/50 px-2 py-1 rounded">
                                    {customer.status === "expired" ? "منتهي" : `متبقي ${days} يوم`}
                                  </span>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 w-full sm:w-auto">
                                {customer.phone && (
                                  <Button
                                    size="sm"
                                    onClick={() =>
                                      window.open(`https://wa.me/${customer.phone?.replace(/\D/g, "")}`, "_blank")
                                    }
                                    className="bg-green-500 hover:bg-green-600 text-white flex-1 sm:flex-none"
                                  >
                                    <MessageCircle className="h-4 w-4 ml-1" />
                                    واتساب
                                  </Button>
                                )}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}

            {/* Customers Tab */}
            {activeTab === "customers" && (rpcAvailable || customersReady) && (
              <div className="space-y-4 sm:space-y-6">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <h2 className="text-xl sm:text-2xl font-bold text-gray-800">إدارة المشتركين</h2>
                  <Button onClick={() => openModal("addCustomer")} className="w-full sm:w-auto">
                    <UserPlus className="h-4 w-4 ml-2" />
                    إضافة مشترك جديد
                  </Button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {/* Account Filter with Search */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-gray-600">تصفية حسب الحساب</label>
                    <div className="relative">
                      <input
                        type="text"
                        placeholder="ابحث عن حساب..."
                        value={accountSearchTerm}
                        onChange={(e) => setAccountSearchTerm(e.target.value.toLowerCase())}
                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <div className="absolute right-2 top-2.5 text-gray-400">
                        <Search className="h-4 w-4" />
                      </div>
                    </div>
                    <select
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={selectedAccountFilter}
                      onChange={(e) => {
                        setSelectedAccountFilter(e.target.value)
                        setSubscriberPage(1)
                      }}
                    >
                      <option value="all">كل الحسابات</option>
                      {accounts
                        .filter(
                          (account) =>
                            account.name.toLowerCase().includes(accountSearchTerm) ||
                            account.platform.toLowerCase().includes(accountSearchTerm),
                        )
                        .map((account) => (
                          <option key={account.id} value={account.id}>
                            {account.name} - {account.platform}
                          </option>
                        ))}
                    </select>
                  </div>

                  {/* Start Date Filter */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-gray-600">من تاريخ الاشتراك</label>
                    <input
                      type="date"
                      value={startDateFilter}
                      onChange={(e) => {
                        setStartDateFilter(e.target.value)
                        setSubscriberPage(1)
                      }}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </div>

                  {/* End Date Filter */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-gray-600">إلى تاريخ الاشتراك</label>
                    <input
                      type="date"
                      value={endDateFilter}
                      onChange={(e) => {
                        setEndDateFilter(e.target.value)
                        setSubscriberPage(1)
                      }}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </div>

                  {/* Expiring Soon Filter */}
                  <div className="flex items-end">
                    <label className="flex items-center gap-2 h-10 px-3 py-2 rounded-md border border-orange-300 bg-orange-50 cursor-pointer hover:bg-orange-100 transition-colors">
                      <input
                        type="checkbox"
                        checked={showExpiringOnly}
                        onChange={(e) => {
                          setShowExpiringOnly(e.target.checked)
                          setSubscriberPage(1)
                        }}
                        className="w-4 h-4 accent-orange-500"
                      />
                      <span className="text-sm font-medium text-orange-700">موشك على الانتهاء</span>
                    </label>
                  </div>
                </div>

                {/* Filters Actions */}
                <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
                  {(startDateFilter || endDateFilter || selectedAccountFilter !== "all" || showExpiringOnly) && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setStartDateFilter("")
                        setEndDateFilter("")
                        setSelectedAccountFilter("all")
                        setAccountSearchTerm("")
                        setShowExpiringOnly(false)
                        setSubscriberPage(1)
                      }}
                      className="w-full sm:w-auto"
                    >
                      مسح الفلاتر
                    </Button>
                  )}
                  <Button
                    onClick={handleCustomersTabExport}
                    className="flex items-center gap-2 bg-green-600 hover:bg-green-700 w-full sm:w-auto"
                  >
                    <FileDown className="h-4 w-4" />
                    تنزيل النتائج
                  </Button>
                </div>

                <div className="relative">
                  <Search className="absolute right-3 top-3 h-5 w-5 text-gray-400" />
                  <Input
                    placeholder="بحث عن مشترك..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pr-10 text-base"
                  />
                </div>

                <div className="overflow-x-auto">
                  <div className="space-y-3 min-w-max sm:min-w-0">
                    {paginatedCustomers.map((customer) => {
                      const account = accounts.find((a) => a.id === customer.account_id)
                      const days = getDaysRemaining(customer.end_date)
                      const subscriptionDuration = getSubscriptionDuration(customer.start_date, customer.end_date)
                      return (
                        <div
                          key={customer.id}
                          className={`flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 p-4 rounded-lg border-2 ${getStatusColor(
                            customer.end_date,
                            customer.status,
                          )}`}
                        >
                          <div className="flex-1">
                            <p className="font-bold text-base sm:text-lg">{customer.name}</p>
                            <p className="text-sm text-gray-600">
                              البريد: {customer.email} | الهاتف: {customer.phone}
                            </p>
                            <p className="text-sm text-gray-600">
                              اشتراك المشترك: من {formatDateArabic(customer.start_date)} إلى {formatDateArabic(customer.end_date)}
                            </p>
                            <p className="text-sm text-gray-600">الحساب: {account?.name} — {account?.platform}</p>
                            {account && (
                              <p className="text-sm text-gray-600">
                                مدة الحساب: من {formatDateArabic(account.created_at)} إلى {account.expiry_date ? formatDateArabic(account.expiry_date) : "غير محدد"}
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-2 mt-2">
                              <span className="text-xs bg-white/70 px-2 py-1 rounded flex items-center gap-1">
                                <Clock className="h-3 w-3" />
                                متبقي {days} يوم
                              </span>
                              <span className="text-xs bg-white/70 px-2 py-1 rounded flex items-center gap-1">
                                <Calendar className="h-3 w-3" />
                                مدة الاشتراك: {subscriptionDuration} يوم
                              </span>
                              {currentAdmin?.role === "super_admin" && (
                                <span className="text-xs bg-white/70 px-2 py-1 rounded">{customer.price} ج.م</span>
                              )}
                              <span className="text-xs bg-white/70 px-2 py-1 rounded flex items-center gap-1">
                                <Calendar className="h-3 w-3" />
                                {formatDate(customer.end_date)}
                              </span>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                            {customer.status === "active" && days >= 0 && days <= 7 && (
                              <Button
                                size="sm"
                                onClick={() => openModal("renewCustomer", customer)}
                                className="bg-green-600 hover:bg-green-700 text-white flex-1 sm:flex-none"
                              >
                                <TrendingUp className="h-4 w-4 ml-1" />
                                تجديد الاشتراك
                              </Button>
                            )}
                            {customer.phone && (
                              <Button
                                size="sm"
                                onClick={() =>
                                  window.open(`https://wa.me/${customer.phone?.replace(/\D/g, "")}`, "_blank")
                                }
                                className="bg-green-500 hover:bg-green-600 text-white flex-1 sm:flex-none"
                              >
                                <MessageCircle className="h-4 w-4 ml-1" />
                                واتساب
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openModal("editCustomer", customer)}
                              className="flex-1 sm:flex-none"
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleDelete("customer", customer.id)}
                              className="hover:bg-red-50 hover:text-red-600 hover:border-red-300 flex-1 sm:flex-none"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {totalSubscriberPages > 1 && (
                  <div className="flex items-center justify-center gap-2 mt-6">
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setSubscriberPage(1)}
                      disabled={subscriberPage === 1}
                    >
                      <ChevronsRight className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setSubscriberPage((p) => Math.max(1, p - 1))}
                      disabled={subscriberPage === 1}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                    <span className="text-sm font-medium mx-2">
                      صفحة {subscriberPage} من {totalSubscriberPages}
                    </span>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setSubscriberPage((p) => Math.min(totalSubscriberPages, p + 1))}
                      disabled={subscriberPage === totalSubscriberPages}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setSubscriberPage(totalSubscriberPages)}
                      disabled={subscriberPage === totalSubscriberPages}
                    >
                      <ChevronsLeft className="h-4 w-4" />
                    </Button>
                  </div>
                )}
            </div>
            )}

            {/* Monthly Renewals Tab */}
            {activeTab === "renewals" && (
              <div className="space-y-4 sm:space-y-6">
                <h2 className="text-xl sm:text-2xl font-bold text-gray-800">
                  تجديدات الشهر الحالي ({monthlyRenewals.length})
                </h2>
                
                {/* Time Filter for Renewals */}
                <TimeFilterComponent tabName="renewals" count={getFilteredTabData("renewals").length} />

                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  {/* Export Renewals Button - Super Admin Only */}
                  {currentAdmin?.role === "super_admin" && monthlyRenewals.length > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="items-center gap-2 border-blue-200 text-blue-700 hover:bg-blue-50 bg-transparent"
                      onClick={() => exportToCSV(monthlyRenewals, "renewals_export")}
                    >
                      <FileDown className="h-4 w-4" />
                      تنزيل البيانات
                    </Button>
                  )}
                </div>

                {/* Summary Card - Super Admin Only */}
                {currentAdmin?.role === "super_admin" && (
                  <div className="bg-gradient-to-r from-blue-500 to-indigo-600 rounded-xl p-6 text-white">
                    <div className="flex items-center gap-4">
                      <RefreshCw className="h-12 w-12" />
                      <div>
                        <p className="text-blue-100">إجمالي إيرادات التجديدات هذا الشهر</p>
                        <p className="text-3xl font-bold">
                          {monthlyRenewals.reduce((sum, r) => sum + (r.price || 0), 0).toLocaleString()} ج.م
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {monthlyRenewals.length > 0 ? (
                  <div className="bg-white rounded-xl shadow-md border border-gray-100 overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="p-3 text-right font-semibold">اسم المشترك</th>
                            <th className="p-3 text-right font-semibold">الحساب</th>
                            <th className="p-3 text-right font-semibold">تاريخ الانتهاء القديم</th>
                            <th className="p-3 text-right font-semibold">تاريخ الانتهاء الجديد</th>
                            {currentAdmin?.role === "super_admin" && (
                              <th className="p-3 text-right font-semibold">السعر</th>
                            )}
                            <th className="p-3 text-right font-semibold">تاريخ التجديد</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {monthlyRenewals.map((renewal) => (
                            <tr key={renewal.id} className="hover:bg-gray-50">
                              <td className="p-3 font-medium">
                                {renewal.customers?.name || "غير معروف"}
                              </td>
                              <td className="p-3">
                                <span className="bg-indigo-100 text-indigo-800 px-2 py-1 rounded-full text-xs">
                                  {renewal.accounts?.name || "غير معروف"}
                                </span>
                              </td>
                              <td className="p-3 text-red-600">
                                {renewal.old_end_date ? new Date(renewal.old_end_date).toLocaleDateString("ar-EG") : "-"}
                              </td>
                              <td className="p-3 text-green-600 font-semibold">
                                {renewal.new_end_date ? new Date(renewal.new_end_date).toLocaleDateString("ar-EG") : "-"}
                              </td>
                              {currentAdmin?.role === "super_admin" && (
                                <td className="p-3 text-indigo-600 font-bold">
                                  {(renewal.price || 0).toLocaleString()} ج.م
                                </td>
                              )}
                              <td className="p-3 text-gray-500">
                                {new Date(renewal.created_at).toLocaleDateString("ar-EG")}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-12 bg-white rounded-xl shadow-md">
                    <RefreshCw className="h-16 w-16 text-gray-300 mx-auto mb-4" />
                    <p className="text-gray-600 text-lg">لا توجد تجديدات هذا الشهر</p>
                  </div>
                )}
              </div>
            )}
            
            {activeTab === "expired" && (expiredViaDb || customersReady) && (
              <div className="space-y-4 sm:space-y-6">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <h2 className="text-xl sm:text-2xl font-bold text-gray-800">الاشتراكات المنتهية</h2>
                  <div className="bg-red-100 text-red-700 px-4 py-2 rounded-lg font-medium">
                  {expiredTotal} اشتراك منتهي
                  </div>
                </div>

                {/* Time Filter for Expired */}
                <TimeFilterComponent tabName="expired" count={expiredTotal} />
                
                {/* Search Input */}
                <div className="relative">
                  <Search className="absolute right-3 top-3 h-5 w-5 text-gray-400" />
                  <Input
                    placeholder="بحث عن مشترك منتهي..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pr-10 text-base"
                  />
                </div>

                {searchTerm && (
                  <div className="text-sm text-gray-600 bg-blue-50 p-3 rounded-lg">
                    النتائج: <span className="font-bold text-blue-600">{expiredTotal}</span> نتيجة
                  </div>
                )}

                <div className="overflow-x-auto">
                  <div className="space-y-3 min-w-max sm:min-w-0">
                    {paginatedExpiredCustomers.map((customer) => {
                        const account = accounts.find((a) => a.id === customer.account_id)
                        const daysExpired = Math.abs(getDaysRemaining(customer.end_date))
                        return (
                          <div
                            key={customer.id}
                            className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 p-4 rounded-lg border-2 bg-red-50 border-red-300"
                          >
                            <div className="flex-1">
                              <p className="font-bold text-base sm:text-lg text-gray-800">{customer.name}</p>
                              <p className="text-sm text-gray-600">{customer.email || customer.phone}</p>
                              <p className="text-sm text-gray-600">{account?.platform}</p>
                              <div className="flex flex-wrap items-center gap-2 mt-2">
                                <span className="text-xs bg-red-200 text-red-700 px-2 py-1 rounded flex items-center gap-1">
                                  <XCircle className="h-3 w-3" />
                                  منتهي منذ {daysExpired} يوم
                                </span>
                                {currentAdmin?.role === "super_admin" && (
                                  <span className="text-xs bg-white px-2 py-1 rounded">{customer.price} ج.م</span>
                                )}
                                <span className="text-xs bg-white px-2 py-1 rounded flex items-center gap-1">
                                  <Calendar className="h-3 w-3" />
                                  {formatDate(customer.end_date)}
                                </span>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openModal("editCustomer", customer)}
                                className="flex-1 sm:flex-none border-indigo-300 text-indigo-700 hover:bg-indigo-50"
                              >
                                <Pencil className="h-4 w-4 ml-1" />
                                تعديل
                              </Button>
                              <Button
                                size="sm"
                                onClick={() => openModal("renewCustomer", customer)}
                                className="bg-green-600 hover:bg-green-700 text-white flex-1 sm:flex-none"
                              >
                                <TrendingUp className="h-4 w-4 ml-1" />
                                تجديد
                              </Button>
                              {customer.phone && (
                                <Button
                                  size="sm"
                                  onClick={() =>
                                    window.open(`https://wa.me/${customer.phone?.replace(/\D/g, "")}`, "_blank")
                                  }
                                  className="bg-green-500 hover:bg-green-600 text-white flex-1 sm:flex-none"
                                >
                                  <MessageCircle className="h-4 w-4 ml-1" />
                                  و��تساب
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleDelete("customer", customer.id)}
                                className="hover:bg-red-100 hover:text-red-600 hover:border-red-300 flex-1 sm:flex-none"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                        )
                      })}

                    {expiredTotal === 0 && !(expiredViaDb && !expiredData) && (
                      <div className="text-center py-12">
                        <CheckCircle className="h-16 w-16 text-green-500 mx-auto mb-4" />
                        <p className="text-gray-600 text-lg">لا توجد اشتراكات منتهية</p>
                      </div>
                    )}
                  </div>
                </div>

                {totalExpiredPages > 1 && (
                  <div className="flex items-center justify-center gap-2 mt-6">
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setExpiredPage(1)}
                      disabled={expiredPage === 1}
                    >
                      <ChevronsRight className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setExpiredPage((p) => Math.max(1, p - 1))}
                      disabled={expiredPage === 1}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                    <span className="text-sm font-medium mx-2">
                      صفحة {expiredPage} من {totalExpiredPages}
                    </span>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setExpiredPage((p) => Math.min(totalExpiredPages, p + 1))}
                      disabled={expiredPage === totalExpiredPages}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setExpiredPage(totalExpiredPages)}
                      disabled={expiredPage === totalExpiredPages}
                    >
                      <ChevronsLeft className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
            )}

            {activeTab === "productsPrices" && currentAdmin?.role === "super_admin" && (
              <ProductsPrices accounts={accounts} activeCounts={allActiveCounts} supabase={supabase} onSaved={() => refreshAccounts()} />
            )}

            {activeTab === "reports" && (
              <DailyReport
                accounts={accounts}
                dataVersion={dataVersion}
                supabase={supabase}
                showMoney={currentAdmin?.role === "super_admin"}
              />
            )}

            {activeTab === "customerProfile" && (
              <CustomerProfile
                dataVersion={dataVersion}
                accounts={accounts}
                supabase={supabase}
                showMoney={currentAdmin?.role === "super_admin"}
                onRenew={(customer) => openModal("renewCustomer", customer)}
              />
            )}

            {/* Accounts Tab */}
            {activeTab === "accounts" && (
              <div className="space-y-4 sm:space-y-6">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <h2 className="text-xl sm:text-2xl font-bold text-gray-800">إدارة الحسابات</h2>
                  <Button
                  onClick={() => openModal("addAccount")}
                  className="bg-indigo-600 hover:bg-indigo-700 w-full sm:w-auto"
                  >
                  <Plus className="h-4 w-4 ml-2" />
                  إضافة حساب جديد
                  </Button>
                </div>

                {/* Time Filter for Accounts */}
                <TimeFilterComponent tabName="accounts" count={getFilteredTabData("accounts").length} />

                {/* Search Input */}
                <div className="relative">
                  <Search className="absolute right-3 top-3 h-5 w-5 text-gray-400" />
                  <Input
                    placeholder="بحث عن حساب..."
                    value={accountSearchTerm}
                    onChange={(e) => setAccountSearchTerm(e.target.value)}
                    className="pr-10 text-base"
                  />
                </div>

                {accountSearchTerm && (
                  <div className="text-sm text-gray-600 bg-blue-50 p-3 rounded-lg">
                    النتائج: <span className="font-bold text-blue-600">{paginatedAccounts.filter(a => a.name.toLowerCase().includes(accountSearchTerm.toLowerCase()) || a.platform.toLowerCase().includes(accountSearchTerm.toLowerCase())).length}</span> نتيجة
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
                  {paginatedAccounts
                    .filter((a) =>
                      accountSearchTerm
                        ? a.name.toLowerCase().includes(accountSearchTerm.toLowerCase()) ||
                          a.platform.toLowerCase().includes(accountSearchTerm.toLowerCase())
                        : true
                    )
                    .map((account) => {
                    // Numbers come from the database; the in-browser customers list is only the fallback
                    const detail = accountDetails[account.id]
                    const detailLoading = !detail && !customersReady
                    const everyone: { id: string; name: string; end_date: string; status: string }[] = detail
                      ? detail.subscribers
                      : customers.filter((c) => c.account_id === account.id)
                    const accountCustomers = everyone.filter((c) => c.status === "active")
                    const availableSlots = account.max_slots - accountCustomers.length
                    const daysRemaining = account.expiry_date ? getDaysRemaining(account.expiry_date) : null
                    const isExpiringSoon = daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 7
                    const accountExpired = isAccountExpired(account)
                    const overCapacity = Math.max(0, accountCustomers.length - account.max_slots)

                    return (
                      <Card
                        key={account.id}
                        className={`hover:shadow-xl transition-shadow cursor-pointer ${
                          accountExpired
                            ? "border-2 border-red-400 bg-red-50"
                            : isExpiringSoon
                              ? "border-2 border-orange-400 bg-orange-50"
                              : ""
                        }`}
                        onClick={() => {
                          if (availableSlots > 0 && !detailLoading) {
                            openModal("addCustomer", { account_id: account.id })
                          }
                        }}
                      >
                        <CardHeader className="pb-3">
                          <div className="flex justify-between items-start">
                            <div className="flex-1">
                              <CardTitle className="text-base sm:text-lg mb-1 flex items-center gap-2">
                                {account.platform}
                                {accountExpired && (
                                  <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-medium text-white">منتهي</span>
                                )}
                              </CardTitle>
                              <p className="text-xs sm:text-sm text-gray-600">{account.name}</p>
                            </div>
                            <div className="flex gap-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  openModal("editAccount", account)
                                }}
                              >
                                <Pencil className="h-4 w-4" />
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleDelete("account", account.id)
                                }}
                                className="hover:text-red-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                        </CardHeader>
                        <CardContent className="space-y-3">
                          {!account.manually_expired && !accountExpired && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="w-full border-red-200 text-red-700 hover:bg-red-50"
                            onClick={(e) => {
                              e.stopPropagation()
                              void setAccountManuallyExpired(account, true)
                            }}
                          >
                            تحويل إلى منتهي
                          </Button>
                          )}
                          {account.manually_expired && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="w-full border-green-200 text-green-700 hover:bg-green-50"
                              onClick={(e) => {
                                e.stopPropagation()
                                void setAccountManuallyExpired(account, false)
                              }}
                            >
                              إعادة تفعيل الحساب
                            </Button>
                          )}
                          {/* Slots */}
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-gray-600">الأماكن المتاحة:</span>
                            <span className={`font-bold ${detailLoading ? "text-gray-400" : availableSlots <= 0 ? "text-red-600" : "text-green-600"}`}>
                              {detailLoading ? "…" : Math.max(0, availableSlots)} / {account.max_slots}
                            </span>
                          </div>
                          {overCapacity > 0 && (
                            <p className="rounded bg-red-100 px-2 py-1 text-xs font-medium text-red-700">
                              ⚠ عدد المشتركين النشطين ({accountCustomers.length}) أكبر من سعة الحساب ({account.max_slots}) بـ {overCapacity}
                            </p>
                          )}

                          {/* Subscribers List */}
                          {accountCustomers.length > 0 && (
                            <div className="bg-gray-50 rounded-lg p-3">
                              <p className="text-xs font-medium text-gray-700 mb-2">المشتركون:</p>
                              <div className="space-y-1">
                                {accountCustomers.map((customer) => {
                                  const days = getDaysRemaining(customer.end_date)
                                  const outlivesAccount = Boolean(
                                    account.expiry_date && customer.end_date && customer.end_date.slice(0, 10) > account.expiry_date.slice(0, 10),
                                  )
                                  return (
                                    <div
                                      key={customer.id}
                                      className="flex justify-between items-center text-xs bg-white p-2 rounded"
                                    >
                                      <span className="font-medium">
                                        {customer.name}
                                        {outlivesAccount && (
                                          <span className="mr-1 text-red-600" title="اشتراكه ينتهي بعد انتهاء الحساب نفسه">⚠</span>
                                        )}
                                      </span>
                                      <span
                                        className={`px-2 py-0.5 rounded ${
                                          days <= 3
                                            ? "bg-red-100 text-red-700"
                                            : days <= 7
                                              ? "bg-yellow-100 text-yellow-700"
                                              : "bg-green-100 text-green-700"
                                        }`}
                                      >
                                        {days} يوم
                                      </span>
                                    </div>
                                  )
                                })}
                              </div>
                            </div>
                          )}

                          {/* Expired subscribers: stay on the account (not deleted), do not use seats */}
                          {(() => {
                            const expiredOnes = everyone.filter((c) => c.status !== "active")
                            if (everyone.length === 0) return null
                            const revenue = detail?.total_paid ?? null
                            const cost = account.actual_subscription_cost
                            const profit = cost != null && revenue != null ? revenue - Number(cost) : null
                            return (
                              <>
                                {expiredOnes.length > 0 && (
                                  <details className="rounded-lg bg-gray-50 p-3" onClick={(e) => e.stopPropagation()}>
                                    <summary className="cursor-pointer text-xs font-medium text-gray-700">
                                      المشتركون المنتهون ({expiredOnes.length}) — لا يشغلون مقاعد
                                    </summary>
                                    <div className="mt-2 space-y-1">
                                      {expiredOnes.map((customer) => (
                                        <div key={customer.id} className="flex items-center justify-between rounded bg-white p-2 text-xs opacity-80">
                                          <span className="font-medium">{customer.name}</span>
                                          <span className="rounded bg-gray-200 px-2 py-0.5 text-gray-700">
                                            منتهي {customer.end_date ? `· ${formatDate(customer.end_date)}` : ""}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </details>
                                )}
                                {currentAdmin?.role === "super_admin" && (
                                  <div className="space-y-1 rounded-lg border border-slate-200 bg-white p-3 text-xs">
                                    <p className="font-medium text-gray-700">
                                      ربح الحساب (كل المشتركين: {accountCustomers.length} نشط + {expiredOnes.length} منتهي)
                                    </p>
                                    <div className="flex justify-between"><span className="text-gray-600">إجمالي المدفوع (اشتراكات + {detail?.renewals_count ?? 0} تجديد):</span><span className="font-bold">{revenue != null ? `${Number(revenue).toLocaleString()} ج.م` : "—"}</span></div>
                                    {!detail && !accountDetailsFailed && <p className="text-gray-500">جارٍ التحميل...</p>}
                                    {accountDetailsFailed && !detail && <p className="text-red-600">تعذر تحميل المدفوعات؛ نفّذ سكربت 015 في قاعدة البيانات.</p>}
                                    <div className="flex justify-between"><span className="text-gray-600">تكلفة الحساب:</span><span className="font-bold">{cost != null ? `${Number(cost).toLocaleString()} ج.م` : "—"}</span></div>
                                    <div className="flex justify-between">
                                      <span className="text-gray-600">الربح:</span>
                                      <span className={`font-bold ${profit == null ? "" : profit >= 0 ? "text-green-700" : "text-red-600"}`}>
                                        {profit != null ? `${profit.toLocaleString()} ج.م` : "—"}
                                      </span>
                                    </div>
                                  </div>
                                )}
                              </>
                            )
                          })()}

                          {/* Expiry Date */}
                          {account.expiry_date && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-gray-600">تاريخ الانتهاء:</span>
                              <div className="text-left">
                                <p className={`font-semibold text-xs ${isExpiringSoon ? "text-orange-700" : ""}`}>
                                  {formatDate(account.expiry_date)}
                                </p>
                                {daysRemaining !== null && (
                                  <p className={`text-xs ${accountExpired ? "font-bold text-red-600" : isExpiringSoon ? "text-orange-600" : "text-gray-500"}`}>
                                    {accountExpired
                                      ? daysRemaining < 0
                                        ? `منتهي منذ ${Math.abs(daysRemaining)} يوم`
                                        : "تم تحويله إلى منتهي"
                                      : `متبقي ${daysRemaining} يوم`}
                                  </p>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Account type & actual cost */}
                          {account.account_type && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-gray-600">نوع الحساب:</span>
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium">{account.account_type}</span>
                            </div>
                          )}
                          {currentAdmin?.role === "super_admin" && account.actual_subscription_cost != null && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-gray-600">تكلفة الاشتراك الفعلية:</span>
                              <span className="font-bold text-rose-600">{Number(account.actual_subscription_cost).toLocaleString()} ج.م</span>
                            </div>
                          )}

                          {/* Price */}
                          {account.price !== null && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-gray-600">السعر:</span>
                              <span className="font-bold text-indigo-600">{account.price} ج.م</span>
                            </div>
                          )}

                          {/* Add Subscriber Button */}
                          {availableSlots > 0 && !detailLoading && (
                            <Button
                              size="sm"
                              className="w-full bg-indigo-600 hover:bg-indigo-700"
                              onClick={(e) => {
                                e.stopPropagation()
                                openModal("addCustomer", { account_id: account.id })
                              }}
                            >
                              <UserPlus className="h-4 w-4 ml-2" />
                              إضافة مشترك ({availableSlots} متاح)
                            </Button>
                          )}
                        </CardContent>
                      </Card>
                    )
                  })}
                </div>

                {totalAccountPages > 1 && (
                  <div className="flex items-center justify-center gap-2 mt-6">
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setAccountPage(1)}
                      disabled={accountPage === 1}
                    >
                      <ChevronsRight className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setAccountPage((p) => Math.max(1, p - 1))}
                      disabled={accountPage === 1}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                    <span className="text-sm font-medium mx-2">
                      صفحة {accountPage} من {totalAccountPages}
                    </span>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setAccountPage((p) => Math.min(totalAccountPages, p + 1))}
                      disabled={accountPage === totalAccountPages}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setAccountPage(totalAccountPages)}
                      disabled={accountPage === totalAccountPages}
                    >
                      <ChevronsLeft className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* Expired Accounts Tab */}
            {activeTab === "expiredAccounts" && (
              <div className="space-y-4 sm:space-y-6">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <h2 className="text-xl sm:text-2xl font-bold text-gray-800">الحسابات المنتهية</h2>
                </div>

                {/* Time Filter for Expired Accounts */}
                <TimeFilterComponent tabName="expiredAccounts" count={getFilteredTabData("expiredAccounts").length} />
                
                {/* Search Input */}
                <div className="relative">
                  <Search className="absolute right-3 top-3 h-5 w-5 text-gray-400" />
                  <Input
                    placeholder="بحث عن حساب منتهي..."
                    value={accountSearchTerm}
                    onChange={(e) => setAccountSearchTerm(e.target.value)}
                    className="pr-10 text-base"
                  />
                </div>

                {accountSearchTerm && (
                  <div className="text-sm text-gray-600 bg-blue-50 p-3 rounded-lg">
                    النتائج: <span className="font-bold text-blue-600">{accounts.filter((a) => isAccountExpired(a)).filter(a => a.name.toLowerCase().includes(accountSearchTerm.toLowerCase()) || a.platform.toLowerCase().includes(accountSearchTerm.toLowerCase())).length}</span> نتيجة
                  </div>
                )}

                {accounts.filter((a) => isAccountExpired(a)).filter(a =>
                  accountSearchTerm
                    ? a.name.toLowerCase().includes(accountSearchTerm.toLowerCase()) ||
                      a.platform.toLowerCase().includes(accountSearchTerm.toLowerCase())
                    : true
                ).length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
                    {accounts
                      .filter((a) => isAccountExpired(a))
                      .filter(a =>
                        accountSearchTerm
                          ? a.name.toLowerCase().includes(accountSearchTerm.toLowerCase()) ||
                            a.platform.toLowerCase().includes(accountSearchTerm.toLowerCase())
                          : true
                      )
                      .map((account) => {
                        const activeCount: number | null = expiredAccountCounts ? (expiredAccountCounts[account.id] ?? 0) : customersReady ? getAccountCustomers(account.id).length : null
                        return (
                          <Card
                            key={account.id}
                            className="border-2 border-red-400 bg-red-50 hover:shadow-xl transition-shadow"
                          >
                            <CardHeader className="pb-3">
                              <div className="flex justify-between items-start">
                                <div className="flex-1">
                                  <CardTitle className="text-base sm:text-lg mb-1 text-red-700">{account.platform}</CardTitle>
                                  <p className="text-xs sm:text-sm text-gray-600">{account.name}</p>
                                </div>
                                <div className="flex gap-1">
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => openModal("editAccount", account)}
                                    className="hover:bg-red-100"
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => handleDelete("account", account.id)}
                                    className="hover:bg-red-100 hover:text-red-600"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </div>
                              </div>
                            </CardHeader>
                            <CardContent className="space-y-2">
                              {account.manually_expired && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="w-full border-green-200 text-green-700 hover:bg-green-50"
                                  onClick={() => void setAccountManuallyExpired(account, false)}
                                >
                                  إعادة تفعيل الحساب
                                </Button>
                              )}
                              {/* Platform */}
                              <div className="flex items-center justify-between text-sm">
                                <span className="text-gray-600">المنصة:</span>
                                <span className="font-semibold">{account.platform}</span>
                              </div>

                              {/* Subscribers Count */}
                              <div className="flex items-center justify-between text-sm">
                                <span className="text-gray-600">المشتركين:</span>
                                <span className={`font-bold ${(activeCount ?? 0) > 0 ? "text-orange-600" : "text-gray-500"}`}>
                                  {activeCount ?? "…"} / {account.max_slots}
                                </span>
                              </div>

                              {/* Subscription Period */}
                              {account.subscription_period && (
                                <div className="flex items-center justify-between text-sm">
                                  <span className="text-gray-600">فترة الاشتراك:</span>
                                  <span className="font-semibold">
                                    {account.subscription_period === "monthly"
                                      ? "شهري"
                                      : account.subscription_period === "quarterly"
                                        ? "ثلاثة أشهر"
                                        : "سنوي"}
                                  </span>
                                </div>
                              )}

                              {/* Expiry Date */}
                              {account.expiry_date && (
                                <div className="flex items-center justify-between text-sm">
                                  <span className="text-gray-600">تاريخ الانتهاء:</span>
                                  <div className="text-left">
                                    <p className="font-semibold text-xs text-red-700">{formatDate(account.expiry_date)}</p>
                                    <p className="text-xs text-red-600">{account.manually_expired ? "منتهي (يدويًا)" : "منتهي"}</p>
                                  </div>
                                </div>
                              )}

                              {/* Price */}
                              {account.price !== null && (
                                <div className="flex items-center justify-between text-sm">
                                  <span className="text-gray-600">السعر:</span>
                                  <span className="font-bold text-indigo-600">{account.price} ج.م</span>
                                </div>
                              )}

                              {/* Renew Button */}
                              <Button
                                size="sm"
                                className="w-full bg-green-600 hover:bg-green-700 text-white"
                                onClick={() => openModal("editAccount", account)}
                              >
                                <TrendingUp className="h-4 w-4 ml-2" />
                                تجديد / تعديل
                              </Button>
                            </CardContent>
                          </Card>
                        )
                      })}
                  </div>
                ) : (
                  <div className="text-center py-12">
                    <CheckCircle className="h-16 w-16 text-green-500 mx-auto mb-4" />
                    <p className="text-gray-600 text-lg">لا توجد حسابات منتهية - جميع حساباتك نشطة</p>
                  </div>
                )}
              </div>
            )}

            {/* Performance Tab - Super Admin Only */}
            {activeTab === "performance" && currentAdmin?.role === "super_admin" && (() => {
              const totalNew = monthlyStats.reduce((sum, m) => sum + m.newSubscriptions, 0)
              const totalRenewals = monthlyStats.reduce((sum, m) => sum + m.renewals, 0)
              const totalExpired = monthlyStats.reduce((sum, m) => sum + m.expired, 0)
              const totalNewRevenue = monthlyStats.reduce((sum, m) => sum + (m.newRevenue || 0), 0)
              const totalRenewalRevenue = monthlyStats.reduce((sum, m) => sum + (m.renewalRevenue || 0), 0)
              const totalRevenue = totalNewRevenue + totalRenewalRevenue

              return (
              <div className="space-y-6">
                <h2 className="text-xl sm:text-2xl font-bold text-gray-800">إحصائيات الأداء</h2>

                {/* Summary Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
                  <div className="bg-white rounded-xl shadow-md p-4 sm:p-6 border border-gray-100">
                    <p className="text-sm text-gray-600 font-medium">إجمالي الإيرادات</p>
                    <p className="text-xl sm:text-2xl font-bold text-indigo-600 mt-2">
                      {totalRevenue.toLocaleString()} ج.م
                    </p>
                  </div>
                  <div className="bg-white rounded-xl shadow-md p-4 sm:p-6 border border-gray-100">
                    <p className="text-sm text-gray-600 font-medium">اشتراكات جديدة ({totalNew})</p>
                    <p className="text-xl sm:text-2xl font-bold text-green-600 mt-2">
                      {totalNewRevenue.toLocaleString()} ج.م
                    </p>
                  </div>
                  <div className="bg-white rounded-xl shadow-md p-4 sm:p-6 border border-gray-100">
                    <p className="text-sm text-gray-600 font-medium">تجديدات ({totalRenewals})</p>
                    <p className="text-xl sm:text-2xl font-bold text-blue-600 mt-2">
                      {totalRenewalRevenue.toLocaleString()} ج.م
                    </p>
                  </div>
                </div>
                
                {/* Additional Stats */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6">
                  <div className="bg-white rounded-xl shadow-md p-4 sm:p-6 border border-gray-100">
                    <p className="text-sm text-gray-600 font-medium">عدد الاشتراكات الجديدة</p>
                    <p className="text-xl sm:text-2xl font-bold text-green-600 mt-2">{totalNew}</p>
                  </div>
                  <div className="bg-white rounded-xl shadow-md p-4 sm:p-6 border border-gray-100">
                    <p className="text-sm text-gray-600 font-medium">عدد التجديدات</p>
                    <p className="text-xl sm:text-2xl font-bold text-blue-600 mt-2">{totalRenewals}</p>
                  </div>
                  <div className="bg-white rounded-xl shadow-md p-4 sm:p-6 border border-gray-100">
                    <p className="text-sm text-gray-600 font-medium">اشتراكات منتهية</p>
                    <p className="text-xl sm:text-2xl font-bold text-red-600 mt-2">{totalExpired}</p>
                  </div>
                </div>

                {/* Monthly Performance Table */}
                <Card>
                  <CardHeader>
                    <CardTitle>الأداء الشهري</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50">
                          <tr>
                            <th className="p-3 text-right font-semibold">الشهر</th>
                            <th className="p-3 text-right font-semibold">اشتراكات جديدة</th>
                            <th className="p-3 text-right font-semibold">إيرادات الجديدة</th>
                            <th className="p-3 text-right font-semibold">تجديدات</th>
                            <th className="p-3 text-right font-semibold">إيرادات التجديد</th>
                            <th className="p-3 text-right font-semibold">إجمالي الإيرادات</th>
                            <th className="p-3 text-right font-semibold">منته��ة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {monthlyStats.map((stat) => {
                            const totalRevenue = (stat.newRevenue || 0) + (stat.renewalRevenue || 0)
                            return (
                            <tr key={stat.month} className="hover:bg-gray-50">
                              <td className="p-3 text-sm">
                                {new Date(stat.month + "-01").toLocaleDateString("ar-EG-u-ca-gregory", {
                                  year: "numeric",
                                  month: "long",
                                  calendar: "gregory",
                                })}
                              </td>
                              <td className="p-3 text-green-600 font-semibold">{stat.newSubscriptions}</td>
                              <td className="p-3 text-green-600 font-bold">{(stat.newRevenue || 0).toLocaleString()} ج.م</td>
                              <td className="p-3 text-blue-600 font-semibold">{stat.renewals}</td>
                              <td className="p-3 text-blue-600 font-bold">{(stat.renewalRevenue || 0).toLocaleString()} ج.م</td>
                              <td className="p-3 text-indigo-600 font-bold">{totalRevenue.toLocaleString()} ج.م</td>
                              <td className="p-3 text-red-600 font-semibold">{stat.expired}</td>
                            </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              </div>
              )
            })()}

            {/* Admins Tab */}
            {activeTab === "admins" && currentAdmin?.role === "super_admin" && (
              <div className="space-y-4 sm:space-y-6">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <h2 className="text-xl sm:text-2xl font-bold text-gray-800">إدارة المدراء</h2>
                  <Button
                    onClick={() => openModal("addAdmin")}
                    className="bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 w-full sm:w-auto"
                  >
                    <ShieldCheck className="h-4 w-4 ml-2" />
                    إضافة مدير جديد
                  </Button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
                  {admins.map((admin) => (
                    <Card key={admin.id} className="hover:shadow-lg transition-shadow">
                      <CardHeader>
                        <div className="flex justify-between items-start">
                          <div>
                            <CardTitle className="text-base sm:text-lg">{admin.full_name}</CardTitle>
                            <p className="text-xs sm:text-sm text-gray-600 mt-1">{admin.email}</p>
                          </div>
                          {admin.id !== currentAdmin.id && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleDelete("admin", admin.id)}
                              className="hover:text-red-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </CardHeader>
                      <CardContent>
                        <div
                          className={`inline-block px-3 py-1 rounded-full text-xs font-medium ${
                            admin.role === "super_admin" ? "bg-purple-100 text-purple-700" : "bg-blue-100 text-blue-700"
                          }`}
                        >
                          {admin.role === "super_admin" ? "مدير رئيسي" : "مدير"}
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Modal */}
      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="max-w-md sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {modalType === "addCustomer" && "إضافة مشترك جديد"}
              {modalType === "editCustomer" && "تعديل بيانات المشترك"}
              {modalType === "renewCustomer" && "تجديد اشت��اك المشترك"}
              {modalType === "addAccount" && "إضافة حساب جديد"}
              {modalType === "editAccount" && "تعديل بيانات الحساب"}
              {modalType === "addAdmin" && "إضافة مدير جديد"}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4">
            {modalType === "renewCustomer" && (
              <>
                <div className="rounded-lg bg-muted p-3 text-sm">
                  <p className="font-medium">{editingItem?.name}</p>
                  <p className="text-muted-foreground">تاريخ الانتهاء الحالي: {editingItem?.end_date}</p>
                </div>
                <div>
                  <Label htmlFor="renewal_email">البريد الإلكتروني</Label>
                  <Input
                    id="renewal_email"
                    name="renewal_email"
                    type="email"
                    value={formData.renewal_email || ""}
                    onChange={handleInputChange}
                    placeholder="أدخل البريد الإلكتروني للمشترك"
                  />
                </div>
                <div>
                  <Label htmlFor="renewal_account_search">الحساب الجديد *</Label>
                  <div className="relative">
                    <Input
                      id="renewal_account_search"
                      type="text"
                      placeholder="اكتب اسم الحساب أو المنصة للبحث..."
                      value={accountSearchInput}
                      onChange={(event) => {
                        setAccountSearchInput(event.target.value)
                        setShowAccountDropdown(true)
                      }}
                      onFocus={() => setShowAccountDropdown(true)}
                      required={!formData.renewal_account_id}
                    />
                    {showAccountDropdown && (
                      <div className="absolute top-full left-0 right-0 z-50 mt-1 max-h-64 overflow-y-auto rounded-md border bg-background shadow-lg">
                        {filteredAccountsForSelect.length > 0 ? (
                          filteredAccountsForSelect.map((account) => (
                            <button
                              key={account.id}
                              type="button"
                              onClick={() => {
                                setFormData({ ...formData, renewal_account_id: account.id })
                                setAccountSearchInput(`${account.platform} - ${account.name}`)
                                setShowAccountDropdown(false)
                              }}
                              className="block w-full border-b p-3 text-right transition-colors hover:bg-muted"
                            >
                              <span className="block text-sm font-medium">{account.platform}</span>
                              <span className="block text-xs text-muted-foreground">{account.name}</span>
                            </button>
                          ))
                        ) : (
                          <div className="p-3 text-center text-sm text-muted-foreground">لا توجد حسابات مطابقة</div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div>
                  <Label htmlFor="renewal_start_date">بداية التجديد *</Label>
                  <Input id="renewal_start_date" name="renewal_start_date" type="date" value={formData.renewal_start_date || ""} onChange={handleInputChange} required />
                </div>
                <div>
                  <Label htmlFor="renewal_days">فترة التجديد بالأيام *</Label>
                  <Input id="renewal_days" name="renewal_days" type="number" min="1" value={formData.renewal_days || "30"} onChange={handleInputChange} required />
                </div>
                <div>
                  <Label htmlFor="renewal_price">قيمة التجديد (ج.م) *</Label>
                  <Input id="renewal_price" name="renewal_price" type="number" min="0" step="0.01" value={formData.renewal_price ?? ""} onChange={handleInputChange} required />
                </div>
              </>
            )}

            {/* Customer Form */}
            {(modalType === "addCustomer" || modalType === "editCustomer") && (
              <>
                <div>
                  <Label htmlFor="name">الاسم *</Label>
                  <Input id="name" name="name" value={formData.name || ""} onChange={handleInputChange} required />
                </div>
                <div>
                  <Label htmlFor="email">البريد الإلكتروني</Label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    value={formData.email || ""}
                    onChange={handleInputChange}
                  />
                </div>
                <div>
                  <Label htmlFor="phone">رقم ال��اتف</Label>
                  <Input id="phone" name="phone" value={formData.phone || ""} onChange={handleInputChange} />
                </div>
                <div>
                  <Label htmlFor="account_search">الحساب *</Label>
                  <div className="relative">
                    <Input
                      id="account_search"
                      type="text"
                      placeholder="ابحث عن الحساب بالاسم أو المنصة..."
                      value={accountSearchInput}
                      onChange={(e) => {
                        setAccountSearchInput(e.target.value)
                        setShowAccountDropdown(true)
                      }}
                      onFocus={() => setShowAccountDropdown(true)}
                      className="w-full"
                    />
                    {showAccountDropdown && (
                      <div className="absolute top-full left-0 right-0 mt-1 border rounded-md bg-white shadow-lg z-50 max-h-64 overflow-y-auto">
                        {filteredAccountsForSelect.length > 0 ? (
                          filteredAccountsForSelect.map((account) => (
                            <div
                              key={account.id}
                              onClick={() => {
                                setFormData({ ...formData, account_id: account.id })
                                setAccountSearchInput(`${account.platform} - ${account.name}`)
                                setShowAccountDropdown(false)
                              }}
                              className="p-3 border-b hover:bg-indigo-50 cursor-pointer transition-colors"
                            >
                              <div className="font-medium text-sm">{account.platform}</div>
                              <div className="text-xs text-gray-600">{account.name}</div>
                              <div className="text-xs text-gray-500 mt-1">
                                {account.max_slots} مقعد • {account.price} ج.م
                              </div>
                            </div>
                          ))
                        ) : (
                          <div className="p-3 text-center text-gray-500 text-sm">
                            لا توجد حسابات مطابقة
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  {formData.account_id && (
                    <p className="text-xs text-green-600 mt-1">✓ تم اختيار الحساب</p>
                  )}
                </div>
                <div>
                  <Label htmlFor="start_date">تاريخ البدء *</Label>
                  <Input
                    id="start_date"
                    name="start_date"
                    type="date"
                    value={formData.start_date || ""}
                    onChange={handleInputChange}
                    required
                  />
                </div>
        <div>
          <Label htmlFor="end_date">تاريخ الانتهاء *</Label>
                    <Input
                      id="end_date"
                      name="end_date"
                      type="date"
                      value={formData.end_date || ""}
                      onChange={handleInputChange}
                      required
                    />
                  </div>
                {(modalType === "addCustomer" || currentAdmin?.role === "super_admin") && (
                  <div>
                    <Label htmlFor="price">السعر (ج.م) *</Label>
                    <Input
                      id="price"
                      name="price"
                      type="number"
                      step="0.01"
                      value={formData.price || ""}
                      onChange={handleInputChange}
                      required
                    />
                  </div>
                )}
                {modalType === "editCustomer" && (
                  <div>
                    <Label htmlFor="status">الحالة</Label>
                    <select
                      id="status"
                      name="status"
                      value={formData.status || "active"}
                      onChange={handleInputChange}
                      className="w-full p-2 border rounded-md"
                    >
                      <option value="active">نشط</option>
                      <option value="expired">منتهي</option>
                      <option value="cancelled">ملغي</option>
                    </select>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <input
                    id="auto_notifications"
                    name="auto_notifications"
                    type="checkbox"
                    checked={formData.auto_notifications ?? true}
                    onChange={handleInputChange}
                    className="w-4 h-4"
                  />
                  <Label htmlFor="auto_notifications">إرسال إشعارات تلقائية</Label>
                </div>
              </>
            )}

            {/* Account Form */}
            {(modalType === "addAccount" || modalType === "editAccount") && (
              <>
                <div>
                  <Label htmlFor="platform">المنصة *</Label>
                  {currentAdmin?.role === "super_admin" ? (
                  <Input
                    id="platform"
                    name="platform"
                    value={formData.platform || ""}
                    onChange={handleInputChange}
                    placeholder="مثال: Netflix, ChatGPT, Spotify"
                    list="platforms"
                    required
                  />
                  ) : (
                  <select
                    id="platform"
                    name="platform"
                    value={formData.platform || ""}
                    onChange={(e) => setFormData({ ...formData, platform: e.target.value })}
                    required
                    className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    <option value="">اختر المنصة</option>
                    {Array.from(new Set(accounts.map((account) => account.platform))).filter(Boolean).map((platform) => (
                      <option key={platform} value={platform}>{platform}</option>
                    ))}
                  </select>
                  )}
                  <datalist id="platforms">
                    {Array.from(new Set([...accounts.map((account) => account.platform), "Netflix", "ChatGPT", "Spotify", "YouTube Premium", "Disney+", "Shahid", "Adobe Creative Cloud"]))
                      .filter(Boolean)
                      .map((platform) => <option key={platform} value={platform} />)}
                  </datalist>
                </div>
                <div>
                  <Label htmlFor="name">اسم الحساب *</Label>
                  <Input id="name" name="name" value={formData.name || ""} onChange={handleInputChange} required />
                </div>
                <div>
                  <Label htmlFor="email">البريد الإلكتروني</Label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    value={formData.email || ""}
                    onChange={handleInputChange}
                  />
                </div>
                <div>
                  <Label htmlFor="password">كلمة المرور</Label>
                  <Input
                    id="password"
                    name="password"
                    type="password"
                    value={formData.password || ""}
                    onChange={handleInputChange}
                  />
                </div>
                <div>
                  <Label htmlFor="account_type">نوع الحساب</Label>
                  <AccountTypeCombobox
                    id="account_type"
                    value={formData.account_type || ""}
                    options={collectAccountTypes(accounts.map((account) => account.account_type), accountTypeExtras)}
                    onChange={(value) => setFormData((prev: any) => ({ ...prev, account_type: value }))}
                    onAddOption={(value) => setAccountTypeExtras((prev) => [...prev, value])}
                    allowCreate={currentAdmin?.role === "super_admin"}
                  />
                </div>
                <div>
                  <Label htmlFor="max_slots">عدد الأماكن *</Label>
                  <Input
                    id="max_slots"
                    name="max_slots"
                    type="number"
                    min="1"
                    value={formData.max_slots || 5}
                    onChange={handleInputChange}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="subscription_period">مدة الاشتراك</Label>
                  <select
                    id="subscription_period"
                    name="subscription_period"
                    value={formData.subscription_period || "monthly"}
                    onChange={handleInputChange}
                    className="w-full p-2 border rounded-md"
                  >
                    <option value="monthly">شهري</option>
                    <option value="quarterly">3 شهور</option>
                    <option value="yearly">سنوي</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="expiry_date">تاريخ الانتهاء</Label>
                  <Input
                    id="expiry_date"
                    name="expiry_date"
                    type="date"
                    value={formData.expiry_date || ""}
                    onChange={handleInputChange}
                  />
                </div>
                <div>
                  <Label htmlFor="price">سعر البيع (ج.م)</Label>
                  <Input
                    id="price"
                    name="price"
                    type="number"
                    min="0"
                    step="0.01"
                    value={formData.price || ""}
                    onChange={handleInputChange}
                  />
                </div>
                <div>
                  <Label htmlFor="actual_subscription_cost">تكلفة الاشتراك الفعلية للحساب (ج.م)</Label>
                  <Input
                    id="actual_subscription_cost"
                    name="actual_subscription_cost"
                    type="number"
                    min="0"
                    step="0.01"
                    value={formData.actual_subscription_cost ?? ""}
                    onChange={handleInputChange}
                    placeholder="تكلفة الحساب كاملة (تُقسم على عدد الأماكن)"
                  />
                </div>
              </>
            )}

            {/* Admin Form */}
            {modalType === "addAdmin" && (
              <>
                <div>
                  <Label htmlFor="full_name">الاسم الكامل *</Label>
                  <Input
                    id="full_name"
                    name="full_name"
                    value={formData.full_name || ""}
                    onChange={handleInputChange}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="email">البريد الإلكتروني *</Label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    value={formData.email || ""}
                    onChange={handleInputChange}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="password">كلمة المرور *</Label>
                  <Input
                    id="password"
                    name="password"
                    type="password"
                    value={formData.password || ""}
                    onChange={handleInputChange}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="role">الصلاحية</Label>
                  <select
                    id="role"
                    name="role"
                    value={formData.role || "admin"}
                    onChange={handleInputChange}
                    className="w-full p-2 border rounded-md"
                  >
                    <option value="admin">مدير</option>
                    <option value="super_admin">مدير رئيسي</option>
                  </select>
                </div>
              </>
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={closeModal}
                className="flex-1 sm:flex-none bg-transparent"
              >
                إلغاء
              </Button>
              <Button type="submit" className="flex-1 sm:flex-none bg-indigo-600 hover:bg-indigo-700">
                حفظ
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Advanced Export Modal */}
      <Dialog open={showExportModal} onOpenChange={setShowExportModal}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>تنزيل البيانات بفلاتر متقدمة</DialogTitle>
          </DialogHeader>

          <div className="space-y-6">
            {/* Platform Filter */}
            <div className="space-y-3 border-b pb-4">
              <h3 className="font-semibold text-gray-800">المنصة (اختياري):</h3>
              <select
                value={exportOptions.accountFilters.platform}
                onChange={(e) => {
                  const newPlatform = e.target.value
                  setExportOptions({
                    ...exportOptions,
                    accountFilters: { ...exportOptions.accountFilters, platform: newPlatform },
                    customerFilters: { ...exportOptions.customerFilters, platform: newPlatform, accountId: "" },
                  })
                }}
                className="w-full px-3 py-2 border border-gray-300 rounded-md"
              >
                <option value="">جميع المنصات</option>
                {uniquePlatforms.map((platform) => (
                  <option key={platform} value={platform}>
                    {platform}
                  </option>
                ))}
              </select>
              {exportOptions.accountFilters.platform && (
                <p className="text-xs text-blue-600">
                  المنصة المختارة: <strong>{exportOptions.accountFilters.platform}</strong>
                  ({accounts.filter(a => a.platform === exportOptions.accountFilters.platform).length} حساب، {customers.filter(c => accounts.some(a => a.platform === exportOptions.accountFilters.platform && a.id === c.account_id)).length} مشترك)
                </p>
              )}
            </div>

            {/* Data Types Selection */}
            <div className="space-y-3 border-b pb-4">
              <h3 className="font-semibold text-gray-800">اختر نوع البيانات:</h3>
              <div className="flex flex-col gap-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={exportOptions.dataTypes.customers}
                    onChange={(e) =>
                      setExportOptions({
                        ...exportOptions,
                        dataTypes: { ...exportOptions.dataTypes, customers: e.target.checked },
                      })
                    }
                    className="w-4 h-4"
                  />
                  <span>العملاء/المشتركين</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={exportOptions.dataTypes.accounts}
                    onChange={(e) =>
                      setExportOptions({
                        ...exportOptions,
                        dataTypes: { ...exportOptions.dataTypes, accounts: e.target.checked },
                      })
                    }
                    className="w-4 h-4"
                  />
                  <span>الحسابات</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={exportOptions.dataTypes.renewals}
                    onChange={(e) =>
                      setExportOptions({
                        ...exportOptions,
                        dataTypes: { ...exportOptions.dataTypes, renewals: e.target.checked },
                      })
                    }
                    className="w-4 h-4"
                  />
                  <span>التجديدات</span>
                </label>
              </div>
            </div>

            {/* Customer Filters */}
            {exportOptions.dataTypes.customers && (
              <div className="space-y-3 border-b pb-4">
                <h3 className="font-semibold text-gray-800">فلاتر العملاء:</h3>
                <div className="space-y-3">
                  <div>
                    <label className="text-sm font-medium">الحساب (اختياري):</label>
                    <select
                      value={exportOptions.customerFilters.accountId}
                      onChange={(e) =>
                        setExportOptions({
                          ...exportOptions,
                          customerFilters: { ...exportOptions.customerFilters, accountId: e.target.value },
                        })
                      }
                      disabled={!exportOptions.customerFilters.platform}
                      className="w-full mt-1 px-3 py-2 border border-gray-300 rounded-md disabled:bg-gray-100 disabled:cursor-not-allowed"
                    >
                      <option value="">
                        {exportOptions.customerFilters.platform ? "جميع الحسابات" : "اختر منصة أولاً"}
                      </option>
                      {exportOptions.customerFilters.platform
                        ? accounts
                            .filter(a => a.platform === exportOptions.customerFilters.platform)
                            .map((account) => (
                              <option key={account.id} value={account.id}>
                                {account.name}
                              </option>
                            ))
                        : accounts.map((account) => (
                            <option key={account.id} value={account.id}>
                              {account.platform} - {account.name}
                            </option>
                          ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-sm font-medium">حالة ال��شتراك:</label>
                    <select
                      value={exportOptions.customerFilters.status}
                      onChange={(e) =>
                        setExportOptions({
                          ...exportOptions,
                          customerFilters: { ...exportOptions.customerFilters, status: e.target.value },
                        })
                      }
                      className="w-full mt-1 px-3 py-2 border border-gray-300 rounded-md"
                    >
                      <option value="all">الكل</option>
                      <option value="active">نشط</option>
                      <option value="expired">منتهي</option>
                      <option value="cancelled">ملغى</option>
                    </select>
                  </div>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={exportOptions.customerFilters.expiringOnly}
                      onChange={(e) =>
                        setExportOptions({
                          ...exportOptions,
                          customerFilters: { ...exportOptions.customerFilters, expiringOnly: e.target.checked },
                        })
                      }
                      className="w-4 h-4"
                    />
                    <span>موشك على الانتهاء (7 أيام)</span>
                  </label>
                </div>
              </div>
            )}

            {/* Account Filters */}
            {exportOptions.dataTypes.accounts && (
              <div className="space-y-3 border-b pb-4">
                <h3 className="font-semibold text-gray-800">فلاتر الحسابات:</h3>
                <div>
                  <label className="text-sm font-medium">حالة الحساب:</label>
                  <select
                    value={exportOptions.accountFilters.status}
                    onChange={(e) =>
                      setExportOptions({
                        ...exportOptions,
                        accountFilters: { ...exportOptions.accountFilters, status: e.target.value },
                      })
                    }
                    className="w-full mt-1 px-3 py-2 border border-gray-300 rounded-md"
                  >
                    <option value="all">الكل</option>
                    <option value="active">نشط</option>
                    <option value="expired">منتهي</option>
                  </select>
                </div>
              </div>
            )}

            {/* Date Range Filter */}
            <div className="space-y-3 border-b pb-4">
              <h3 className="font-semibold text-gray-800">نطاق التاريخ:</h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium">من:</label>
                  <input
                    type="date"
                    value={exportOptions.dateRange.start}
                    onChange={(e) =>
                      setExportOptions({
                        ...exportOptions,
                        dateRange: { ...exportOptions.dateRange, start: e.target.value },
                      })
                    }
                    className="w-full mt-1 px-3 py-2 border border-gray-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium">إلى:</label>
                  <input
                    type="date"
                    value={exportOptions.dateRange.end}
                    onChange={(e) =>
                      setExportOptions({
                        ...exportOptions,
                        dateRange: { ...exportOptions.dateRange, end: e.target.value },
                      })
                    }
                    className="w-full mt-1 px-3 py-2 border border-gray-300 rounded-md"
                  />
                </div>
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setShowExportModal(false)}>
              إلغاء
            </Button>
            <Button
              className="bg-green-600 hover:bg-green-700 text-white"
              onClick={handleAdvancedExport}
            >
              <FileDown className="h-4 w-4 mr-2" />
              تنزيل البيانات
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
