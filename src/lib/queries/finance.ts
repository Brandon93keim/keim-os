import { parseISO } from "date-fns"
import { createClient } from "@/lib/supabase/client"
import {
  RECONCILIATION_MARKER,
  reconciliationDelta,
  reconciliationDescription,
  type ReconciliationDelta,
} from "@/lib/finance/reconciliation"
import type { AccountWithBalance, TransactionWithRelations, AllocationRuleWithAccount, Category, CategoryInput } from "@/lib/finance/types"
import type { AccountFormValues, TransactionFormValues, AllocationRuleFormValues } from "@/lib/finance/schemas"

export type DistributionLine = {
  label: string
  destination_account_id: string
  amount: number
}

export type TransactionFilters = {
  account_id?: string
  business_id?: string
  type?: "income" | "expense" | "transfer"
  date_from?: string
  date_to?: string
}

export async function listAccounts(): Promise<AccountWithBalance[]> {
  const supabase = createClient()
  const { data, error } = await supabase
    .from("accounts_with_balance")
    .select("*")
    .eq("is_active", true)
    .order("sort_order")
  if (error) throw error
  return (data ?? []) as unknown as AccountWithBalance[]
}

export async function listAllAccounts(): Promise<AccountWithBalance[]> {
  const supabase = createClient()
  const { data, error } = await supabase
    .from("accounts_with_balance")
    .select("*")
    .order("sort_order")
  if (error) throw error
  return (data ?? []) as unknown as AccountWithBalance[]
}

export async function createAccount(values: AccountFormValues): Promise<void> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")
  const { error } = await supabase.from("accounts").insert({
    user_id: user.id,
    name: values.name,
    type: values.type,
    kind: values.kind,
    credit_subtype: values.type === "credit_card" ? values.credit_subtype : null,
    starting_balance: values.kind === "liability" ? -Math.abs(values.starting_balance) : values.starting_balance,
    business_id: values.business_id,
    is_active: values.is_active,
  })
  if (error) throw error
}

export async function updateAccount(id: string, values: AccountFormValues): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase
    .from("accounts")
    .update({
      name: values.name,
      type: values.type,
      kind: values.kind,
      credit_subtype: values.type === "credit_card" ? values.credit_subtype : null,
      starting_balance: values.kind === "liability" ? -Math.abs(values.starting_balance) : values.starting_balance,
      business_id: values.business_id,
      is_active: values.is_active,
    })
    .eq("id", id)
  if (error) throw error
}

export async function setAccountActive(id: string, is_active: boolean): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase.from("accounts").update({ is_active }).eq("id", id)
  if (error) throw error
}

// Permanent delete. The RPC removes the account and its ledger atomically and
// raises if the account funded transfers into other accounts, so surface its
// message verbatim rather than deleting anything from the client.
export async function deleteAccount(id: string): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase.rpc("delete_account", { p_account_id: id })
  if (error) throw new Error(error.message)
}

export async function getAccountTransactionCount(id: string): Promise<number> {
  const supabase = createClient()
  const { count, error } = await supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("account_id", id)
  if (error) throw error
  return count ?? 0
}

export type ReconcileInput = {
  account: { id: string; name: string; current_balance: number }
  statement_balance: number
  occurred_on: string // yyyy-MM-dd
}

/**
 * Writes the single adjusting row that brings a revolving card in line with its
 * statement, in the exact shape of the manual reconciliations already in the
 * ledger: excluded from P&L, no category, booked against the card itself.
 * Returns null — and writes nothing — when the balance already matches.
 */
export async function createReconciliation(
  input: ReconcileInput
): Promise<ReconciliationDelta | null> {
  const delta = reconciliationDelta(
    Number(input.account.current_balance),
    input.statement_balance
  )
  if (!delta) return null

  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")

  const { error } = await supabase.from("transactions").insert({
    user_id: user.id,
    account_id: input.account.id,
    transfer_to_account_id: null,
    type: delta.type,
    amount: delta.amount,
    occurred_on: input.occurred_on,
    description: reconciliationDescription(input.account.name, parseISO(input.occurred_on)),
    business_id: null,
    category_id: null,
    excluded_from_pnl: true,
    notes: null,
  })
  if (error) throw error
  return delta
}

// Latest reconciliation date per account, keyed by account id. Reconciliations
// have no marker column — they're identified by the description convention in
// lib/finance/reconciliation.ts — so this filters on that phrase.
export async function listLastReconciliations(
  accountIds: string[]
): Promise<Record<string, string>> {
  if (!accountIds.length) return {}

  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")

  const { data, error } = await supabase
    .from("transactions")
    .select("account_id, occurred_on")
    .eq("user_id", user.id)
    .eq("excluded_from_pnl", true)
    .in("account_id", accountIds)
    .ilike("description", `%${RECONCILIATION_MARKER}%`)
    .order("occurred_on", { ascending: false })

  if (error) throw error

  // Rows arrive newest first, so the first hit per account is the latest.
  const latest: Record<string, string> = {}
  for (const row of data ?? []) {
    if (!latest[row.account_id]) latest[row.account_id] = row.occurred_on
  }
  return latest
}

export async function listTransactions(
  filters?: TransactionFilters
): Promise<TransactionWithRelations[]> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")

  let query = supabase
    .from("transactions")
    .select(`
      *,
      account:accounts!account_id(id, name, kind),
      transfer_to_account:accounts!transfer_to_account_id(id, name)
    `)
    .eq("user_id", user.id)
    .order("occurred_on", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(100)

  if (filters?.account_id) query = query.eq("account_id", filters.account_id)
  if (filters?.business_id) query = query.eq("business_id", filters.business_id)
  if (filters?.type) query = query.eq("type", filters.type)
  if (filters?.date_from) query = query.gte("occurred_on", filters.date_from)
  if (filters?.date_to) query = query.lte("occurred_on", filters.date_to)

  const { data, error } = await query
  if (error) throw error
  return (data ?? []) as unknown as TransactionWithRelations[]
}

export async function createTransaction(values: TransactionFormValues): Promise<void> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")
  const { error } = await supabase.from("transactions").insert({
    user_id: user.id,
    account_id: values.account_id,
    transfer_to_account_id: values.type === "transfer" ? values.transfer_to_account_id : null,
    type: values.type,
    amount: values.amount,
    occurred_on: values.occurred_on,
    description: values.description,
    business_id: values.type === "transfer" ? null : values.business_id,
    category_id: values.type === "transfer" ? null : values.category_id,
    excluded_from_pnl: values.type === "transfer" ? false : values.excluded_from_pnl,
    notes: values.notes,
  })
  if (error) throw error
}

export async function updateTransaction(
  id: string,
  values: TransactionFormValues
): Promise<void> {
  const supabase = createClient()

  const { data: existing, error: fetchError } = await supabase
    .from("transactions")
    .select("payment_id, bill_payment_id, invoice_id")
    .eq("id", id)
    .single()
  if (fetchError) throw fetchError

  const isSystemLinked = !!(existing.payment_id || existing.bill_payment_id || existing.invoice_id)

  const payload = isSystemLinked
    ? {
        description: values.description,
        notes: values.notes,
        occurred_on: values.occurred_on,
        business_id: values.business_id,
      }
    : {
        account_id: values.account_id,
        transfer_to_account_id: values.type === "transfer" ? values.transfer_to_account_id : null,
        type: values.type,
        amount: values.amount,
        occurred_on: values.occurred_on,
        description: values.description,
        business_id: values.type === "transfer" ? null : values.business_id,
        category_id: values.type === "transfer" ? null : values.category_id,
        excluded_from_pnl: values.type === "transfer" ? false : values.excluded_from_pnl,
        notes: values.notes,
      }

  const { error } = await supabase
    .from("transactions")
    .update(payload)
    .eq("id", id)
  if (error) throw error
}

export async function deleteTransaction(id: string): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase.from("transactions").delete().eq("id", id)
  if (error) throw error
}

// The single source for every P&L-shaped number — the business P&L, the income
// review, and budget "spent" all derive from this. Rows flagged
// excluded_from_pnl drop out here, which is what keeps them off all three.
export async function listPnLTransactions(
  dateFrom: string,
  dateTo: string
): Promise<TransactionWithRelations[]> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")

  // Supabase caps every response at 1,000 rows, so a year of transactions gets
  // silently cut off (oldest months first). Page through until a short page.
  const PAGE = 1000
  const rows: TransactionWithRelations[] = []
  for (let start = 0; ; start += PAGE) {
    const { data, error } = await supabase
      .from("transactions")
      .select(`
        *,
        account:accounts!account_id(id, name, kind),
        transfer_to_account:accounts!transfer_to_account_id(id, name)
      `)
      .eq("user_id", user.id)
      .in("type", ["income", "expense"])
      .eq("excluded_from_pnl", false)
      .gte("occurred_on", dateFrom)
      .lte("occurred_on", dateTo)
      .order("occurred_on", { ascending: false })
      .order("id", { ascending: true }) // stable order so pages never overlap or skip
      .range(start, start + PAGE - 1)

    if (error) throw error
    const page = (data ?? []) as unknown as TransactionWithRelations[]
    rows.push(...page)
    if (page.length < PAGE) break
  }
  return rows
}

// "personal" → business_id IS NULL; any other string → business_id = that UUID.
// Only returns income/expense (no transfers), and skips excluded_from_pnl rows,
// so the summary reconciles with P&L rows.
export async function listDrillDownTransactions(
  businessParam: string,
  dateFrom: string,
  dateTo: string
): Promise<TransactionWithRelations[]> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")

  let query = supabase
    .from("transactions")
    .select(`
      *,
      account:accounts!account_id(id, name, kind),
      transfer_to_account:accounts!transfer_to_account_id(id, name)
    `)
    .eq("user_id", user.id)
    .in("type", ["income", "expense"])
    .eq("excluded_from_pnl", false)
    .gte("occurred_on", dateFrom)
    .lte("occurred_on", dateTo)
    .order("occurred_on", { ascending: false })
    .order("created_at", { ascending: false })

  if (businessParam === "personal") {
    query = query.is("business_id", null)
  } else {
    query = query.eq("business_id", businessParam)
  }

  const { data, error } = await query
  if (error) throw error
  return (data ?? []) as unknown as TransactionWithRelations[]
}

export async function listAllocationRules(): Promise<AllocationRuleWithAccount[]> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")
  const { data, error } = await supabase
    .from("allocation_rules")
    .select(`
      *,
      destination_account:accounts!destination_account_id(id, name)
    `)
    .eq("user_id", user.id)
    .order("sort_order")
  if (error) throw error
  return (data ?? []) as unknown as AllocationRuleWithAccount[]
}

export async function createAllocationRule(values: AllocationRuleFormValues): Promise<void> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")
  const { error } = await supabase.from("allocation_rules").insert({
    user_id: user.id,
    label: values.label,
    destination_account_id: values.destination_account_id,
    percentage: values.percentage,
  })
  if (error) throw error
}

export async function updateAllocationRule(
  id: string,
  values: AllocationRuleFormValues
): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase
    .from("allocation_rules")
    .update({
      label: values.label,
      destination_account_id: values.destination_account_id,
      percentage: values.percentage,
    })
    .eq("id", id)
  if (error) throw error
}

export async function deleteAllocationRule(id: string): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase.from("allocation_rules").delete().eq("id", id)
  if (error) throw error
}

export async function listCategories(): Promise<Category[]> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")
  const { data, error } = await supabase
    .from("categories")
    .select("*")
    .eq("user_id", user.id)
    .order("kind")
    .order("sort_order")
    .order("name")
  if (error) throw error
  return (data ?? []) as unknown as Category[]
}

export async function createCategory(input: CategoryInput): Promise<void> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")

  const { data: maxRow, error: maxError } = await supabase
    .from("categories")
    .select("sort_order")
    .eq("user_id", user.id)
    .eq("kind", input.kind)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (maxError) throw maxError

  const { error } = await supabase.from("categories").insert({
    user_id: user.id,
    name: input.name,
    kind: input.kind,
    monthly_budget: input.monthly_budget,
    color: input.color,
    is_active: input.is_active,
    sort_order: (maxRow?.sort_order ?? 0) + 1,
  })
  if (error) throw error
}

export async function updateCategory(id: string, input: CategoryInput): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase
    .from("categories")
    .update({
      name: input.name,
      kind: input.kind,
      monthly_budget: input.monthly_budget,
      color: input.color,
      is_active: input.is_active,
    })
    .eq("id", id)
  if (error) throw error
}

export async function deleteCategory(id: string): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase.from("categories").delete().eq("id", id)
  if (error) throw error
}

export async function listAccountTransactions(
  accountId: string
): Promise<TransactionWithRelations[]> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")

  const { data, error } = await supabase
    .from("transactions")
    .select(`
      *,
      account:accounts!account_id(id, name, kind),
      transfer_to_account:accounts!transfer_to_account_id(id, name)
    `)
    .eq("user_id", user.id)
    .or(`account_id.eq.${accountId},transfer_to_account_id.eq.${accountId}`)
    .order("occurred_on", { ascending: false })
    .order("created_at", { ascending: false })

  if (error) throw error
  return (data ?? []) as unknown as TransactionWithRelations[]
}

export async function getDistribution(
  incomeId: string
): Promise<TransactionWithRelations[]> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")

  const { data, error } = await supabase
    .from("transactions")
    .select(`
      *,
      account:accounts!account_id(id, name, kind),
      transfer_to_account:accounts!transfer_to_account_id(id, name)
    `)
    .eq("user_id", user.id)
    .eq("source_transaction_id", incomeId)
    .order("created_at", { ascending: true })

  if (error) throw error
  return (data ?? []) as unknown as TransactionWithRelations[]
}

export async function createDistribution(
  income: { id: string; account_id: string; occurred_on: string },
  lines: DistributionLine[]
): Promise<void> {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")

  const rows = lines
    .filter((l) => l.amount > 0)
    .filter((l) => l.destination_account_id !== income.account_id)
    .map((l) => ({
      user_id: user.id,
      account_id: income.account_id,
      transfer_to_account_id: l.destination_account_id,
      type: "transfer" as const,
      amount: l.amount,
      occurred_on: income.occurred_on,
      business_id: null,
      source_transaction_id: income.id,
      description: `Allocation: ${l.label}`,
      notes: null,
    }))

  if (!rows.length) return

  const { error } = await supabase.from("transactions").insert(rows)
  if (error) throw error
}

export async function undoDistribution(incomeId: string): Promise<void> {
  const supabase = createClient()
  const { error } = await supabase
    .from("transactions")
    .delete()
    .eq("source_transaction_id", incomeId)
  if (error) throw error
}
