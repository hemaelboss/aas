"use client"

import { useMemo, useRef, useState } from "react"
import { Plus } from "lucide-react"
import { Input } from "@/components/ui/input"

// Always offered in the list, even when no account uses them yet (new ones can still be added)
export const DEFAULT_ACCOUNT_TYPES = [
  "ChatGPT خاص",
  "ChatGPT مشترك",
  "ChatGPT مشترك 250",
  "ChatGPT Business Team",
  "Claude",
  "Claude Pro",
  "Claude max",
  "CapCut",
  "capcut pro 500k",
  "capcut pro 1600k",
  "capcut pro جهاز واحد",
  "Canva",
  "Gemini plus",
  "Gemini pro",
  "gemini invitation",
  "Muse AI",
  "ElevenLabs Creator",
]

/** Merge default types with the types already used by accounts (unique, trimmed, sorted). */
export function collectAccountTypes(used: Array<string | null | undefined>, extra: string[] = []) {
  const all = [...DEFAULT_ACCOUNT_TYPES, ...extra, ...used]
    .map((type) => (type ?? "").trim())
    .filter(Boolean)
  return Array.from(new Set(all)).sort((a, b) => a.localeCompare(b, "ar"))
}

type Props = {
  value: string
  options: string[]
  onChange: (value: string) => void
  /** Called when the user adds a type that is not in the list yet. */
  onAddOption?: (value: string) => void
  id?: string
  placeholder?: string
  className?: string
  /** false = choose from the list only (normal admins) */
  allowCreate?: boolean
}

/** Select with search and the ability to add a new value. */
export function AccountTypeCombobox({ value, options, onChange, onAddOption, id, placeholder, className, allowCreate = true }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState<string | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // While typing show the query, otherwise show the selected value
  const text = query ?? value
  const normalized = (query ?? "").trim().toLocaleLowerCase()
  const filtered = useMemo(
    () => (normalized ? options.filter((option) => option.toLocaleLowerCase().includes(normalized)) : options),
    [options, normalized],
  )
  const typed = (query ?? "").trim()
  const canAdd = allowCreate && typed.length > 0 && !options.some((option) => option.toLocaleLowerCase() === typed.toLocaleLowerCase())

  const choose = (next: string) => {
    onChange(next)
    setQuery(null)
    setOpen(false)
  }

  return (
    <div className={`relative ${className ?? ""}`}>
      <Input
        id={id}
        type="text"
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        value={text}
        placeholder={placeholder ?? "ابحث أو اختر نوع الحساب..."}
        onFocus={() => {
          if (closeTimer.current) clearTimeout(closeTimer.current)
          setOpen(true)
        }}
        onBlur={() => {
          // Delay so a click on an option registers first
          closeTimer.current = setTimeout(() => {
            setOpen(false)
            setQuery(null)
          }, 150)
        }}
        onChange={(event) => {
          setQuery(event.target.value)
          setOpen(true)
          if (event.target.value === "") onChange("")
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && open) {
            event.preventDefault()
            if (canAdd) {
              onAddOption?.(typed)
              choose(typed)
            } else if (filtered.length === 1) choose(filtered[0])
          }
          if (event.key === "Escape") {
            setOpen(false)
            setQuery(null)
          }
        }}
      />
      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-md border bg-background shadow-lg">
          {filtered.map((option) => (
            <button
              key={option}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
              className={`block w-full border-b px-3 py-2 text-right text-sm transition-colors last:border-b-0 hover:bg-muted ${option === value ? "bg-muted font-semibold" : ""}`}
            >
              {option}
            </button>
          ))}
          {canAdd && (
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onAddOption?.(typed)
                choose(typed)
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-right text-sm font-medium text-emerald-700 transition-colors hover:bg-emerald-50"
            >
              <Plus className="size-4" aria-hidden="true" />
              إضافة نوع جديد «{typed}»
            </button>
          )}
          {filtered.length === 0 && !canAdd && <div className="px-3 py-2 text-center text-sm text-muted-foreground">لا توجد أنواع</div>}
        </div>
      )}
    </div>
  )
}
