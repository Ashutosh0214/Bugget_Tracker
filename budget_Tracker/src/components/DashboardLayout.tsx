import React, { useState, useEffect, useMemo, useRef } from 'react';
import Sidebar from './sideBar';
import CustomSelect from './ui/CustomSelect';
import MonthlySetupModal from './MonthlySetupModal';
import SocialLoginButtons from './SocialLoginButtons';
import TextAnimation from '@/components/ui/staggerText';
import { useAuth } from '../context/AuthContext';
import { aiApi, budgetApi, BudgetData, BudgetWriteData, transactionApi, TransactionData, TransactionWriteData } from '../lib/api';
import { generateFinancialInsights, InsightSeverity, InsightType } from '../lib/financialInsights';
import { BudgetRisk, calculateFinancialForecast } from '../lib/financialForecast';
import {
  answerFinancialQuestionWithContext,
  AssistantConversationContext,
  detectFinancialIntent,
} from '../lib/financialAssistant';

import { 
  Search, 
  Bell, 
  Plus, 
  ArrowDownRight, 
  Wallet, 
  PiggyBank, 
  Sparkles, 
  Send, 
  Bot,
  ArrowRight,
  DollarSign,
  MoreHorizontal,
  Pencil,
  Trash2,
  X,
  RotateCcw,
  CalendarDays,
  Menu,
} from 'lucide-react';

export interface DashboardLayoutProps {
  accountLinked?: boolean;
  newAccount?: boolean;
  mode?: 'light' | 'dark';
  onToggleMode?: () => void;
  onExitDashboard?: () => void;
  onLogout?: () => void;
  onReturnToLanding?: () => void;
}

export interface ChatMessage {
  sender: 'ai' | 'user';
  text: string;
}

type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP';

const CURRENCY_STORAGE_KEY = 'spendzy_currency';
const DEFAULT_TRANSACTION_TYPE_KEY = 'spendzy_default_transaction_type';
const AI_INSIGHTS_ENABLED_KEY = 'spendzy_ai_insights_enabled';
const PREDICTIONS_ENABLED_KEY = 'spendzy_predictions_enabled';
const BUDGET_WARNING_ENABLED_KEY = 'spendzy_budget_warning_enabled';
const BUDGET_EXCEEDED_ENABLED_KEY = 'spendzy_budget_exceeded_enabled';
const SUPPORTED_CURRENCIES: CurrencyCode[] = ['INR', 'USD', 'EUR', 'GBP'];
const delay = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

const renderAssistantInline = (text: string) =>
  text.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
    part.startsWith('**') && part.endsWith('**')
      ? <strong key={index}>{part.slice(2, -2)}</strong>
      : <React.Fragment key={index}>{part}</React.Fragment>,
  );

const renderAssistantText = (text: string) => text.split('\n').map((rawLine, index) => {
  const line = rawLine.trimEnd();
  const bullet = /^[-•]\s+(.+)$/.exec(line);
  const numbered = /^\d+\.\s+(.+)$/.exec(line);
  const heading = /^#{1,3}\s+(.+)$/.exec(line);
  if (bullet || numbered) return <div key={index} className="flex gap-2 pl-1"><span aria-hidden="true">•</span><span>{renderAssistantInline((bullet || numbered)![1])}</span></div>;
  if (heading) return <strong key={index} className="mt-1 block">{renderAssistantInline(heading[1])}</strong>;
  if (!line) return <span key={index} className="block h-2" />;
  return <span key={index} className="block">{renderAssistantInline(line)}</span>;
});

const getStoredBoolean = (key: string, fallback = true) => {
  const stored = localStorage.getItem(key);
  return stored === null ? fallback : stored === 'true';
};

function PreferenceToggle({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-violet-500 focus:ring-offset-2 focus:ring-offset-background ${checked ? 'bg-violet-600' : 'bg-muted-foreground/30'}`}>
      <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${checked ? 'left-6' : 'left-1'}`} />
    </button>
  );
}
const CURRENCY_LOCALES: Record<CurrencyCode, string> = {
  INR: 'en-IN',
  USD: 'en-US',
  EUR: 'de-DE',
  GBP: 'en-GB',
};

const getInitialCurrency = (): CurrencyCode => {
  const savedCurrency = localStorage.getItem(CURRENCY_STORAGE_KEY);
  return SUPPORTED_CURRENCIES.includes(savedCurrency as CurrencyCode)
    ? (savedCurrency as CurrencyCode)
    : 'INR';
};

interface DashboardSummary {
  netWorth: number;
  monthlyExpense: number;
  monthlyIncome: number;
  savingsRate: number;
}

interface MonthlyCashFlow {
  key: string;
  month: string;
  income: number;
  expense: number;
}

interface CategoryBreakdown {
  category: string;
  amount: number;
  percent: number;
  color: string;
}

const ANALYTICS_COLORS = ['#7c3aed', '#4f46e5', '#f59e0b', '#f43f5e', '#10b981', '#06b6d4', '#8b5cf6', '#64748b'];

const getDatePeriod = (date: string): { month: number; year: number } | null => {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(date);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]) };
};

interface TransactionFormState {
  name: string;
  amount: string;
  category: string;
  type: 'income' | 'expense';
}

interface BudgetFormState extends Omit<BudgetWriteData, 'amount'> {
  amount: string;
}

const EMPTY_TRANSACTION_FORM: TransactionFormState = {
  name: '',
  amount: '',
  category: 'Groceries',
  type: 'expense',
};

const getStoredDefaultTransactionType = (): TransactionFormState['type'] =>
  localStorage.getItem(DEFAULT_TRANSACTION_TYPE_KEY) === 'income' ? 'income' : 'expense';

const createNewTransactionForm = (
  type: TransactionFormState['type'] = getStoredDefaultTransactionType(),
): TransactionFormState => ({
  ...EMPTY_TRANSACTION_FORM,
  type,
  category: type === 'income' ? 'Income' : 'Groceries',
});

const DEFAULT_CATEGORIES = [
  'Groceries',
  'Shopping',
  'Miscellaneous',
  'Technology',
  'Entertainment',
  'Transport',
  'Income',
];
const BUDGET_CATEGORIES = ['Groceries', 'Entertainment', 'Transport', 'Shopping', 'Bills', 'Dining', 'Health', 'Education', 'Miscellaneous', 'Other'];
const MONTH_NAMES = Array.from({ length: 12 }, (_, index) =>
  new Date(2026, index, 1).toLocaleDateString('en-IN', { month: 'long' }),
);

const formatDisplayLabel = (value: string): string =>
  value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : value;

const getTransactionType = (transaction: TransactionData): 'income' | 'expense' =>
  transaction.amount >= 0 ? 'income' : 'expense';

const parseTransactionDate = (date: string): Date | null => {
  const parsed = new Date(`${date}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const getInitials = (name?: string): string => {
  const parts = name?.trim().split(/\s+/).filter(Boolean) ?? [];
  if (parts.length === 0) return 'U';
  return parts.slice(0, 2).map((part) => part[0]).join('').toUpperCase();
};

const getBudgetStatus = (percent: number) => {
  if (percent >= 100) return { label: 'Exceeded', bar: 'bg-rose-500', badge: 'bg-rose-500/10 text-rose-500 border-rose-500/20' };
  if (percent >= 90) return { label: 'Warning', bar: 'bg-amber-500', badge: 'bg-amber-500/10 text-amber-500 border-amber-500/20' };
  if (percent >= 70) return { label: 'Getting close', bar: 'bg-violet-500', badge: 'bg-violet-500/10 text-violet-500 border-violet-500/20' };
  return { label: 'Safe', bar: 'bg-emerald-500', badge: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20' };
};

export default function DashboardLayout({ mode = 'light', newAccount = false, accountLinked = false, onToggleMode, onExitDashboard, onLogout, onReturnToLanding }: DashboardLayoutProps) {
  const { user, isAuthenticated } = useAuth();
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [transactions, setTransactions] = useState<TransactionData[]>([]);
  const [transactionsLoading, setTransactionsLoading] = useState<boolean>(true);
  const [transactionsError, setTransactionsError] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [currency, setCurrency] = useState<CurrencyCode>(getInitialCurrency);
  const [defaultTransactionType, setDefaultTransactionType] = useState<'expense' | 'income'>(getStoredDefaultTransactionType);
  const [aiInsightsEnabled, setAiInsightsEnabled] = useState(() => getStoredBoolean(AI_INSIGHTS_ENABLED_KEY));
  const [predictionsEnabled, setPredictionsEnabled] = useState(() => getStoredBoolean(PREDICTIONS_ENABLED_KEY));
  const [budgetWarningEnabled, setBudgetWarningEnabled] = useState(() => getStoredBoolean(BUDGET_WARNING_ENABLED_KEY));
  const [budgetExceededEnabled, setBudgetExceededEnabled] = useState(() => getStoredBoolean(BUDGET_EXCEEDED_ENABLED_KEY));
  const [preferenceFeedback, setPreferenceFeedback] = useState('');
  const preferenceFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currencyFormatter = useMemo(
    () => new Intl.NumberFormat(CURRENCY_LOCALES[currency], {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }),
    [currency],
  );
  const formatCurrency = (amount: number) => currencyFormatter.format(amount);
  const formatSignedCurrency = (amount: number) =>
    `${amount > 0 ? '+' : '-'}${formatCurrency(Math.abs(amount))}`;
  
  // New Transaction Form State
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [newTx, setNewTx] = useState<TransactionFormState>(createNewTransactionForm);
  const [editingTransaction, setEditingTransaction] = useState<TransactionData | null>(null);
  const [deletingTransaction, setDeletingTransaction] = useState<TransactionData | null>(null);
  const [openActionId, setOpenActionId] = useState<string | number | null>(null);
  const [transactionMutationError, setTransactionMutationError] = useState<string>('');
  const [isSavingTransaction, setIsSavingTransaction] = useState<boolean>(false);
  const [isDeletingTransaction, setIsDeletingTransaction] = useState<boolean>(false);
  const [showMonthlySetup, setShowMonthlySetup] = useState(false);
  const [monthlySetupFeedback, setMonthlySetupFeedback] = useState('');
  const monthlySetupFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentDate = new Date();
  const [selectedBudgetMonth, setSelectedBudgetMonth] = useState(currentDate.getMonth() + 1);
  const [selectedBudgetYear, setSelectedBudgetYear] = useState(currentDate.getFullYear());
  const [budgets, setBudgets] = useState<BudgetData[]>([]);
  const [budgetsLoading, setBudgetsLoading] = useState(false);
  const [budgetsError, setBudgetsError] = useState('');
  const [showBudgetModal, setShowBudgetModal] = useState(false);
  const [editingBudget, setEditingBudget] = useState<BudgetData | null>(null);
  const [deletingBudget, setDeletingBudget] = useState<BudgetData | null>(null);
  const [budgetForm, setBudgetForm] = useState<BudgetFormState>({
    category: 'Groceries', amount: '5000', month: currentDate.getMonth() + 1, year: currentDate.getFullYear(),
  });
  const [budgetMutationError, setBudgetMutationError] = useState('');
  const [isSavingBudget, setIsSavingBudget] = useState(false);
  const [isDeletingBudget, setIsDeletingBudget] = useState(false);
  const [openBudgetActionId, setOpenBudgetActionId] = useState<string | number | null>(null);

  const userFirstName = user?.name.trim().split(/\s+/)[0] || 'there';
  const userInitials = getInitials(user?.name);

  // AI Assistant Chat State
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState<string>('');
  const [chatThinking, setChatThinking] = useState(false);
  const chatMessagesRef = useRef<HTMLDivElement>(null);
  const chatSubmittingRef = useRef(false);
  const chatSessionRef = useRef(0);
  const chatContextRef = useRef<AssistantConversationContext>({});

  // Fetch only the authenticated user's transactions from the existing API.
  useEffect(() => {
    let cancelled = false;

    if (!isAuthenticated) {
      setTransactions([]);
      setTransactionsLoading(false);
      return () => {
        cancelled = true;
      };
    }

    setTransactionsLoading(true);
    setTransactionsError('');
    transactionApi
      .getAll()
      .then((res) => {
        if (!cancelled) setTransactions(Array.isArray(res.transactions) ? res.transactions : []);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.error('Failed to load transactions:', error);
        setTransactions([]);
        setTransactionsError('We could not load your transactions. Please try again later.');
      })
      .finally(() => {
        if (!cancelled) setTransactionsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  useEffect(() => {
    let cancelled = false;
    if (!isAuthenticated || !['budgets', 'analytics', 'ai-insights', 'predictions', 'ai-assistant'].includes(activeTab)) return;
    setBudgetsLoading(true);
    setBudgetsError('');
    budgetApi.getAll(selectedBudgetMonth, selectedBudgetYear)
      .then((response) => {
        if (!cancelled) setBudgets(response.budgets);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.error('Failed to load budgets:', error);
        setBudgets([]);
        setBudgetsError('Unable to load budgets. Please try again.');
      })
      .finally(() => {
        if (!cancelled) setBudgetsLoading(false);
      });
    return () => { cancelled = true; };
  }, [activeTab, isAuthenticated, selectedBudgetMonth, selectedBudgetYear, transactions]);

  const summary = useMemo<DashboardSummary>(() => {
    const now = new Date();
    let totalIncome = 0;
    let totalExpenses = 0;
    let monthlyIncome = 0;
    let monthlyExpense = 0;

    for (const transaction of transactions) {
      const amount = Number(transaction.amount);
      if (!Number.isFinite(amount)) continue;

      const type = getTransactionType(transaction);
      const absoluteAmount = Math.abs(amount);
      if (type === 'income') totalIncome += absoluteAmount;
      else totalExpenses += absoluteAmount;

      const transactionDate = parseTransactionDate(transaction.date);
      const isCurrentMonth = transactionDate
        && transactionDate.getFullYear() === now.getFullYear()
        && transactionDate.getMonth() === now.getMonth();
      if (!isCurrentMonth) continue;

      if (type === 'income') monthlyIncome += absoluteAmount;
      else monthlyExpense += absoluteAmount;
    }

    const rawSavingsRate = monthlyIncome > 0
      ? ((monthlyIncome - monthlyExpense) / monthlyIncome) * 100
      : 0;

    return {
      netWorth: totalIncome - totalExpenses,
      monthlyExpense,
      monthlyIncome,
      savingsRate: Number.isFinite(rawSavingsRate) ? Math.max(0, Math.min(100, rawSavingsRate)) : 0,
    };
  }, [transactions]);

  const cashFlow = useMemo<MonthlyCashFlow[]>(() => {
    const now = new Date();
    const months = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1);
      return {
        key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
        month: date.toLocaleDateString('en-IN', { month: 'short' }),
        income: 0,
        expense: 0,
      };
    });
    const byMonth = new Map(months.map((month) => [month.key, month]));

    for (const transaction of transactions) {
      const date = parseTransactionDate(transaction.date);
      const amount = Number(transaction.amount);
      if (!date || !Number.isFinite(amount)) continue;
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const month = byMonth.get(key);
      if (!month) continue;
      month[getTransactionType(transaction)] += Math.abs(amount);
    }

    return months;
  }, [transactions]);

  const cashFlowMaximum = useMemo(
    () => Math.max(0, ...cashFlow.flatMap((month) => [month.income, month.expense])),
    [cashFlow],
  );
  const sixMonthIncome = cashFlow.reduce((total, month) => total + month.income, 0);
  const sixMonthExpense = cashFlow.reduce((total, month) => total + month.expense, 0);

  const transactionCategories = useMemo(() => {
    const categoryMap = new Map<string, string>();
    for (const category of DEFAULT_CATEGORIES) categoryMap.set(category.toLowerCase(), category);
    for (const transaction of transactions) {
      const category = transaction.category.trim();
      if (category) categoryMap.set(category.toLowerCase(), formatDisplayLabel(category));
    }
    return Array.from(categoryMap.values()).sort((first, second) => first.localeCompare(second));
  }, [transactions]);

  const modalTransactionCategories = useMemo(() => {
    const categoryMap = new Map<string, string>();
    const defaultCategories = newTx.type === 'income'
      ? ['Income']
      : DEFAULT_CATEGORIES.filter((category) => category !== 'Income');

    for (const category of defaultCategories) categoryMap.set(category.toLowerCase(), category);
    for (const transaction of transactions) {
      if (getTransactionType(transaction) !== newTx.type) continue;
      const category = transaction.category.trim();
      if (category) categoryMap.set(category.toLowerCase(), formatDisplayLabel(category));
    }

    return Array.from(categoryMap.values()).sort((first, second) => first.localeCompare(second));
  }, [newTx.type, transactions]);

  const filteredTransactions = useMemo(() => {
    const normalizedSearch = searchTerm.trim().toLowerCase();
    return transactions.filter((transaction) => {
      const matchesCategory = categoryFilter === 'All'
        || transaction.category.toLowerCase() === categoryFilter.toLowerCase();
      const matchesSearch = !normalizedSearch
        || transaction.name.toLowerCase().includes(normalizedSearch)
        || transaction.category.toLowerCase().includes(normalizedSearch);
      return matchesCategory && matchesSearch;
    });
  }, [categoryFilter, searchTerm, transactions]);

  const analytics = useMemo(() => {
    const selected = transactions.filter((transaction) => {
      const period = getDatePeriod(transaction.date);
      return period?.month === selectedBudgetMonth && period.year === selectedBudgetYear;
    });
    const expenses = selected.filter((transaction) => getTransactionType(transaction) === 'expense');
    const income = selected
      .filter((transaction) => getTransactionType(transaction) === 'income')
      .reduce((total, transaction) => total + Math.abs(Number(transaction.amount) || 0), 0);
    const expense = expenses.reduce((total, transaction) => total + Math.abs(Number(transaction.amount) || 0), 0);
    const netSavings = income - expense;
    const savingsRate = income > 0 ? (netSavings / income) * 100 : 0;

    const categoryTotals = new Map<string, { label: string; amount: number }>();
    for (const transaction of expenses) {
      const key = transaction.category.trim().toLowerCase() || 'other';
      const current = categoryTotals.get(key);
      categoryTotals.set(key, {
        label: current?.label ?? formatDisplayLabel(transaction.category.trim() || 'Other'),
        amount: (current?.amount ?? 0) + Math.abs(Number(transaction.amount) || 0),
      });
    }
    const categories: CategoryBreakdown[] = Array.from(categoryTotals.entries())
      .map(([key, item]) => ({
        category: item.label,
        amount: item.amount,
        percent: expense > 0 ? (item.amount / expense) * 100 : 0,
        color: ANALYTICS_COLORS[[...key].reduce((sum, character) => sum + character.charCodeAt(0), 0) % ANALYTICS_COLORS.length],
      }))
      .sort((first, second) => second.amount - first.amount);

    const trend: MonthlyCashFlow[] = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(selectedBudgetYear, selectedBudgetMonth - 1 - (5 - index), 1);
      return {
        key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
        month: date.toLocaleDateString('en-IN', { month: 'short' }),
        income: 0,
        expense: 0,
      };
    });
    const trendByKey = new Map(trend.map((item) => [item.key, item]));
    for (const transaction of transactions) {
      const period = getDatePeriod(transaction.date);
      if (!period) continue;
      const item = trendByKey.get(`${period.year}-${String(period.month).padStart(2, '0')}`);
      if (!item) continue;
      item[getTransactionType(transaction)] += Math.abs(Number(transaction.amount) || 0);
    }

    const previousDate = new Date(selectedBudgetYear, selectedBudgetMonth - 2, 1);
    const previousExpense = transactions.reduce((total, transaction) => {
      const period = getDatePeriod(transaction.date);
      return period?.month === previousDate.getMonth() + 1
        && period.year === previousDate.getFullYear()
        && getTransactionType(transaction) === 'expense'
        ? total + Math.abs(Number(transaction.amount) || 0)
        : total;
    }, 0);
    const selectedPeriodStart = new Date(selectedBudgetYear, selectedBudgetMonth - 1, 1);
    const currentPeriodStart = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
    const daysForAverage = selectedPeriodStart.getTime() === currentPeriodStart.getTime()
      ? currentDate.getDate()
      : new Date(selectedBudgetYear, selectedBudgetMonth, 0).getDate();

    return {
      selected,
      income,
      expense,
      netSavings,
      savingsRate,
      categories,
      trend,
      trendMaximum: Math.max(0, ...trend.flatMap((item) => [item.income, item.expense])),
      previousExpense,
      topCategory: categories[0] ?? null,
      largestExpense: Math.max(0, ...expenses.map((transaction) => Math.abs(Number(transaction.amount) || 0))),
      averageDailySpend: expense / Math.max(1, daysForAverage),
      expenseCount: expenses.length,
    };
  }, [currentDate, selectedBudgetMonth, selectedBudgetYear, transactions]);

  const analyticsDonut = useMemo(() => {
    if (analytics.categories.length === 0) return 'conic-gradient(hsl(var(--muted)) 0 100%)';
    let offset = 0;
    const stops = analytics.categories.map((category) => {
      const start = offset;
      offset += category.percent;
      return `${category.color} ${start}% ${offset}%`;
    });
    return `conic-gradient(${stops.join(', ')})`;
  }, [analytics.categories]);

  const financialInsights = useMemo(
    () => generateFinancialInsights(transactions, budgets, selectedBudgetMonth, selectedBudgetYear, formatCurrency),
    [budgets, currencyFormatter, selectedBudgetMonth, selectedBudgetYear, transactions],
  );

  const insightStyles: Record<InsightSeverity, string> = {
    positive: 'border-emerald-500/25 bg-emerald-500/5',
    info: 'border-violet-500/25 bg-violet-500/5',
    warning: 'border-amber-500/30 bg-amber-500/5',
    critical: 'border-rose-500/30 bg-rose-500/5',
  };
  const insightIcons: Record<InsightType, string> = {
    budget: '⚠️', spending: '📈', saving: '💰', category: '🧾', trend: '↗️',
  };

  const forecast = useMemo(
    () => calculateFinancialForecast(transactions, budgets, selectedBudgetMonth, selectedBudgetYear, currentDate),
    [budgets, currentDate, selectedBudgetMonth, selectedBudgetYear, transactions],
  );
  const budgetRiskLabels: Record<BudgetRisk, string> = {
    'on-track': 'On track', 'at-risk': 'At risk', 'likely-to-exceed': 'Likely to exceed', 'already-exceeded': 'Already exceeded',
  };

  useEffect(() => {
    localStorage.setItem(CURRENCY_STORAGE_KEY, currency);
  }, [currency]);

  useEffect(() => () => {
    if (preferenceFeedbackTimerRef.current) clearTimeout(preferenceFeedbackTimerRef.current);
    if (monthlySetupFeedbackTimerRef.current) clearTimeout(monthlySetupFeedbackTimerRef.current);
  }, []);

  const showPreferenceSaved = () => {
    setPreferenceFeedback('Preference saved');
    if (preferenceFeedbackTimerRef.current) clearTimeout(preferenceFeedbackTimerRef.current);
    preferenceFeedbackTimerRef.current = setTimeout(() => setPreferenceFeedback(''), 1800);
  };

  const saveBooleanPreference = (key: string, value: boolean, setter: (value: boolean) => void) => {
    localStorage.setItem(key, String(value));
    setter(value);
    showPreferenceSaved();
  };

  useEffect(() => {
    const container = chatMessagesRef.current;
    container?.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
  }, [chatMessages, chatThinking]);

  const handleSelectTab = (tab: string) => {
    if (tab === 'ai-assistant') {
      setSelectedBudgetMonth(currentDate.getMonth() + 1);
      setSelectedBudgetYear(currentDate.getFullYear());
      setBudgets([]);
      setBudgetsLoading(true);
    }
    setActiveTab(tab);
  };

  const openAddTransaction = () => {
    const preferredType = getStoredDefaultTransactionType();
    setEditingTransaction(null);
    setDefaultTransactionType(preferredType);
    setNewTx(createNewTransactionForm(preferredType));
    setTransactionMutationError('');
    setOpenActionId(null);
    setShowAddModal(true);
  };

  const openEditTransaction = (transaction: TransactionData) => {
    setEditingTransaction(transaction);
    setNewTx({
      name: transaction.name,
      amount: String(Math.abs(Number(transaction.amount))),
      category: transaction.category,
      type: getTransactionType(transaction),
    });
    setTransactionMutationError('');
    setOpenActionId(null);
    setShowAddModal(true);
  };

  useEffect(() => {
    if (!showAddModal || editingTransaction) return;

    const preferredType = getStoredDefaultTransactionType();
    setDefaultTransactionType(preferredType);
    setNewTx(createNewTransactionForm(preferredType));
  }, [showAddModal, editingTransaction]);

  const closeTransactionModal = () => {
    if (isSavingTransaction) return;
    setShowAddModal(false);
    setEditingTransaction(null);
    setNewTx(createNewTransactionForm());
    setTransactionMutationError('');
  };

  const handleSaveTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTx.name.trim() || !newTx.amount || isSavingTransaction) return;

    const numAmount = parseFloat(newTx.amount);
    if (!Number.isFinite(numAmount) || numAmount < 0) {
      setTransactionMutationError('Please enter a valid positive amount.');
      return;
    }
    const finalAmount = newTx.type === 'expense' ? -Math.abs(numAmount) : Math.abs(numAmount);

    const createdData: TransactionWriteData = {
      name: newTx.name.trim(),
      category: newTx.category,
      amount: finalAmount,
      date: editingTransaction?.date || new Date().toISOString().split('T')[0],
      status: editingTransaction?.status || 'Completed',
      icon: newTx.type === 'expense' ? '💸' : '💰',
    };

    if (!isAuthenticated) return;

    setIsSavingTransaction(true);
    setTransactionMutationError('');
    try {
      const res = editingTransaction?.id !== undefined
        ? await transactionApi.update(editingTransaction.id, createdData)
        : await transactionApi.create(createdData);
      if (res.transaction) {
        setTransactions((current) => editingTransaction?.id !== undefined
          ? current.map((transaction) => transaction.id === editingTransaction.id ? res.transaction : transaction)
          : [res.transaction, ...current]);
        setTransactionsError('');
      }
    } catch (error: unknown) {
      console.error(`Failed to ${editingTransaction ? 'update' : 'create'} transaction:`, error);
      setTransactionMutationError(
        editingTransaction ? 'Unable to update transaction. Please try again.' : 'Unable to add transaction. Please try again.',
      );
      return;
    } finally {
      setIsSavingTransaction(false);
    }

    setShowAddModal(false);
    setEditingTransaction(null);
    setNewTx(createNewTransactionForm());
  };

  const handleDeleteTransaction = async () => {
    if (deletingTransaction?.id === undefined || isDeletingTransaction) return;
    setIsDeletingTransaction(true);
    setTransactionMutationError('');
    try {
      await transactionApi.delete(deletingTransaction.id);
      setTransactions((current) => current.filter((transaction) => transaction.id !== deletingTransaction.id));
      setTransactionsError('');
      setDeletingTransaction(null);
    } catch (error: unknown) {
      console.error('Failed to delete transaction:', error);
      setTransactionMutationError('Unable to delete transaction. Please try again.');
    } finally {
      setIsDeletingTransaction(false);
    }
  };

  const handleMonthlySetupSaved = (createdTransactions: TransactionData[], message: string) => {
    setTransactions((current) => [...createdTransactions, ...current].sort((first, second) => {
      const dateOrder = second.date.localeCompare(first.date);
      if (dateOrder !== 0) return dateOrder;
      return Number(second.id ?? 0) - Number(first.id ?? 0);
    }));
    setTransactionsError('');
    setShowMonthlySetup(false);
    setMonthlySetupFeedback(message);
    if (monthlySetupFeedbackTimerRef.current) clearTimeout(monthlySetupFeedbackTimerRef.current);
    monthlySetupFeedbackTimerRef.current = setTimeout(() => setMonthlySetupFeedback(''), 3500);

    void budgetApi.getAll(selectedBudgetMonth, selectedBudgetYear)
      .then((response) => setBudgets(Array.isArray(response.budgets) ? response.budgets : []))
      .catch((error: unknown) => console.error('Failed to refresh budgets after monthly setup:', error));
  };

  const openCreateBudget = () => {
    setEditingBudget(null);
    setBudgetForm({ category: 'Groceries', amount: '5000', month: selectedBudgetMonth, year: selectedBudgetYear });
    setBudgetMutationError('');
    setShowBudgetModal(true);
  };

  const openEditBudget = (budget: BudgetData) => {
    setEditingBudget(budget);
    setBudgetForm({ category: budget.category, amount: String(budget.amount), month: budget.month, year: budget.year });
    setBudgetMutationError('');
    setOpenBudgetActionId(null);
    setShowBudgetModal(true);
  };

  const handleSaveBudget = async (event: React.FormEvent) => {
    event.preventDefault();
    const amount = Number(budgetForm.amount);
    if (!Number.isFinite(amount) || amount <= 0 || isSavingBudget) {
      setBudgetMutationError('Monthly limit must be greater than zero.');
      return;
    }
    const payload: BudgetWriteData = { ...budgetForm, amount };
    setIsSavingBudget(true);
    setBudgetMutationError('');
    try {
      const response = editingBudget
        ? await budgetApi.update(editingBudget.id, payload)
        : await budgetApi.create(payload);
      if (response.budget.month === selectedBudgetMonth && response.budget.year === selectedBudgetYear) {
        setBudgets((current) => editingBudget
          ? current.map((budget) => budget.id === editingBudget.id ? response.budget : budget)
          : [...current, response.budget].sort((a, b) => a.category.localeCompare(b.category)));
      } else if (editingBudget) {
        setBudgets((current) => current.filter((budget) => budget.id !== editingBudget.id));
      }
      setShowBudgetModal(false);
      setEditingBudget(null);
    } catch (error: unknown) {
      console.error(`Failed to ${editingBudget ? 'update' : 'create'} budget:`, error);
      const message = error instanceof Error && error.message.includes('already exists')
        ? 'A budget already exists for this category and month.'
        : `Unable to ${editingBudget ? 'update' : 'create'} budget. Please try again.`;
      setBudgetMutationError(message);
    } finally {
      setIsSavingBudget(false);
    }
  };

  const handleDeleteBudget = async () => {
    if (!deletingBudget || isDeletingBudget) return;
    setIsDeletingBudget(true);
    setBudgetMutationError('');
    try {
      await budgetApi.delete(deletingBudget.id);
      setBudgets((current) => current.filter((budget) => budget.id !== deletingBudget.id));
      setDeletingBudget(null);
    } catch (error: unknown) {
      console.error('Failed to delete budget:', error);
      setBudgetMutationError('Unable to delete budget. Please try again.');
    } finally {
      setIsDeletingBudget(false);
    }
  };

  const submitChatQuestion = async (question: string) => {
    const normalizedQuestion = question.trim();
    if (!normalizedQuestion || chatSubmittingRef.current || transactionsLoading || budgetsLoading) return;
    const chatSession = chatSessionRef.current;
    chatSubmittingRef.current = true;
    setChatMessages((previous) => [...previous, { sender: 'user', text: normalizedQuestion }]);
    setChatInput('');
    setChatThinking(true);
    const startedAt = Date.now();
    try {
      let answer: string;
      if (transactionsError || budgetsError) {
        answer = "I couldn't access your latest financial data. Please try again.";
      } else {
        const categories = Array.from(new Set([...transactions.map((item) => item.category), ...budgets.map((item) => item.category)].filter(Boolean)));
        const detected = detectFinancialIntent(normalizedQuestion, categories);
        try {
          const recentHistory = chatMessages.slice(-10).map((message) => ({
            role: message.sender === 'ai' ? 'assistant' as const : 'user' as const,
            content: message.text.slice(0, 2000),
          }));
          const response = await aiApi.chat(normalizedQuestion, recentHistory, chatContextRef.current);
          // New Chat can finish while a previous request is still in flight.
          if (chatSession !== chatSessionRef.current) return;
          if (response.source === 'fallback' && detected.intent !== 'unknown') {
            const result = answerFinancialQuestionWithContext(
              normalizedQuestion, transactions, budgets, currentDate, formatCurrency, chatContextRef.current,
            );
            answer = result.text;
            chatContextRef.current = result.context;
          } else {
            answer = response.reply;
            chatContextRef.current = response.context;
          }
        } catch {
          answer = "I couldn't reach the assistant. Your message wasn't processed. Please try again.";
        }
      }
      const remainingDelay = Math.max(0, 250 - (Date.now() - startedAt));
      if (remainingDelay > 0) await delay(remainingDelay);
      if (chatSession !== chatSessionRef.current) return;
      setChatMessages((previous) => [...previous, { sender: 'ai', text: answer }]);
    } finally {
      if (chatSession === chatSessionRef.current) {
        setChatThinking(false);
        chatSubmittingRef.current = false;
      }
    }
  };

  const handleNewChat = () => {
    chatSessionRef.current += 1;
    chatSubmittingRef.current = false;
    chatContextRef.current = {};
    setChatMessages([]);
    setChatInput('');
    setChatThinking(false);
  };

  const handleSendChatMessage = (e: React.FormEvent) => {
    e.preventDefault();
    submitChatQuestion(chatInput);
  };

  return (
    <div className="flex h-screen w-full bg-background text-foreground overflow-hidden font-sans">
      {/* Left Sidebar */}
      <Sidebar 
        activeTab={activeTab}
        onSelectTab={(tab) => { handleSelectTab(tab); setMobileSidebarOpen(false); }}
        mobileOpen={mobileSidebarOpen}
        onMobileClose={() => setMobileSidebarOpen(false)}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        mode={mode}
        onToggleMode={onToggleMode}
        onExitDashboard={onExitDashboard}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden bg-muted/20">
        
        {/* Top Header Bar */}
        <header className="h-16 px-3 sm:px-6 border-b border-border bg-card/80 backdrop-blur-md flex items-center justify-between gap-2 shrink-0 z-20">
          <button type="button" onClick={() => setMobileSidebarOpen(true)} className="rounded-xl border border-border p-2 text-muted-foreground hover:bg-muted md:hidden" aria-label="Open navigation">
            <Menu className="h-4 w-4" />
          </button>
          <div className="flex items-center gap-3 flex-1 max-w-md">
            <div className="relative w-full">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input 
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search transactions, budgets, or ask AI..."
                className="w-full rounded-xl border border-border bg-muted/40 pl-10 pr-4 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 transition-all"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setShowMonthlySetup(true)}
              className="flex items-center gap-2 rounded-xl border border-violet-500/25 bg-violet-500/5 px-3 py-2 text-xs font-semibold text-violet-600 transition-colors hover:bg-violet-500/10 dark:text-violet-300"
              aria-label="Open Monthly Financial Setup"
            >
              <CalendarDays className="h-4 w-4" />
              <span className="hidden md:inline">Quick Setup</span>
            </button>

            {/* Single Transaction Action */}
            <button
              onClick={openAddTransaction}
              className="flex items-center gap-2 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white shadow-md shadow-violet-600/30 hover:bg-violet-700 transition-all cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">Add Transaction</span>
            </button>

            {/* Notification Bell */}
            <button className="relative p-2 rounded-xl border border-border bg-card text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer">
              <Bell className="h-4 w-4" />
              <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-violet-500 ring-2 ring-card" />
            </button>

            {/* User Profile */}
            <div className="flex items-center gap-2 pl-2 border-l border-border">
              <div className="h-8 w-8 rounded-full bg-gradient-to-tr from-violet-600 to-indigo-600 text-white flex items-center justify-center font-bold text-xs shadow-md">
                {userInitials}
              </div>
            </div>
          </div>
        </header>

        {/* Dynamic Tab Body */}
        <main className="min-w-0 flex-1 overflow-y-auto p-3 sm:p-6 space-y-6">
          
          {/* TAB 1: DASHBOARD OVERVIEW */}
          {activeTab === 'dashboard' && (
            <div className="space-y-6 animate-in fade-in duration-300">
              
              {/* Welcome Banner */}
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 p-6 rounded-3xl bg-gradient-to-r from-violet-600 via-indigo-600 to-purple-700 text-white shadow-xl shadow-violet-600/20">
                <div className="space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wider text-violet-200 bg-white/10 px-3 py-1 rounded-full border border-white/20">
                    Financial Overview
                  </span>
                  <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                    <TextAnimation divideBy="word" delay={0.1}>
                      <span role={newAccount || accountLinked ? 'status' : undefined}>{accountLinked ? `Account linked successfully, ${userFirstName}!` : newAccount ? `Welcome to Spendze, ${userFirstName}! Your account is ready.` : `Welcome back, ${userFirstName}! 👋`}</span>
                    </TextAnimation>
                  </h1>
                  <p className="text-xs sm:text-sm text-violet-100/90">
                    <TextAnimation divideBy="word" delay={0.25}>
                      Here is your real-time financial status & AI smart suggestions.
                    </TextAnimation>
                  </p>
                </div>
                <button 
                  onClick={() => setActiveTab('ai-insights')}
                  className="group flex items-center gap-2 rounded-xl bg-white text-violet-950 px-4 py-2.5 text-xs font-bold shadow-lg hover:bg-violet-50 transition-all cursor-pointer"
                >
                  <Sparkles className="h-4 w-4 text-violet-600 group-hover:rotate-12 transition-transform" />
                  <span>View AI Insights</span>
                </button>
              </div>

              {/* Stat Cards Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                
                {/* Total Balance */}
                <div className="p-5 rounded-2xl border border-border bg-card shadow-sm space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-medium text-muted-foreground">Total Net Worth</span>
                    <div className="p-2 rounded-xl bg-violet-500/10 text-violet-500">
                      <Wallet className="h-4 w-4" />
                    </div>
                  </div>
                  <div>
                    <h3 className="text-2xl font-bold text-foreground tracking-tight">
                      {transactionsLoading ? '—' : formatCurrency(summary.netWorth)}
                    </h3>
                    <div className="h-4 mt-1" />
                  </div>
                </div>

                {/* Monthly Spend */}
                <div className="p-5 rounded-2xl border border-border bg-card shadow-sm space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-medium text-muted-foreground">Monthly Expense</span>
                    <div className="p-2 rounded-xl bg-rose-500/10 text-rose-500">
                      <ArrowDownRight className="h-4 w-4" />
                    </div>
                  </div>
                  <div>
                    <h3 className="text-2xl font-bold text-foreground tracking-tight">
                      {transactionsLoading ? '—' : formatCurrency(summary.monthlyExpense)}
                    </h3>
                    <div className="h-4 mt-1" />
                  </div>
                </div>

                {/* Monthly Income */}
                <div className="p-5 rounded-2xl border border-border bg-card shadow-sm space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-medium text-muted-foreground">Monthly Income</span>
                    <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-500">
                      <DollarSign className="h-4 w-4" />
                    </div>
                  </div>
                  <div>
                    <h3 className="text-2xl font-bold text-foreground tracking-tight">
                      {transactionsLoading ? '—' : formatCurrency(summary.monthlyIncome)}
                    </h3>
                    <div className="h-4 mt-1" />
                  </div>
                </div>

                {/* Savings Goal */}
                <div className="p-5 rounded-2xl border border-border bg-card shadow-sm space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-medium text-muted-foreground">Savings Rate</span>
                    <div className="p-2 rounded-xl bg-amber-500/10 text-amber-500">
                      <PiggyBank className="h-4 w-4" />
                    </div>
                  </div>
                  <div>
                    <h3 className="text-2xl font-bold text-foreground tracking-tight">
                      {transactionsLoading ? '—' : `${summary.savingsRate.toFixed(1).replace(/\.0$/, '')}%`}
                    </h3>
                    <div className="w-full bg-muted h-1.5 rounded-full overflow-hidden mt-2">
                      <div
                        className="bg-amber-500 h-full rounded-full transition-all duration-500"
                        style={{ width: transactionsLoading ? '0%' : `${summary.savingsRate}%` }}
                      />
                    </div>
                  </div>
                </div>

              </div>

              {/* Main Visual Section: Income vs Expense Chart & Quick Breakdown */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                
                {/* Cash Flow Visualizer Chart */}
                <div className="lg:col-span-2 p-6 rounded-3xl border border-border bg-card shadow-sm space-y-6">
                  <div className="flex justify-between items-center">
                    <div>
                      <h2 className="text-base font-bold text-foreground">Cash Flow Overview</h2>
                      <p className="text-xs text-muted-foreground">Income vs Expenses over the past 6 months</p>
                    </div>
                    <span className="text-xs font-semibold bg-violet-500/10 text-violet-500 px-2.5 py-1 rounded-lg border border-violet-500/20">
                      {new Date().getFullYear()} YTD
                    </span>
                  </div>

                  {transactionsLoading ? (
                    <div className="h-56 rounded-2xl bg-muted/40 animate-pulse" aria-label="Loading cash-flow data" />
                  ) : cashFlowMaximum === 0 ? (
                    <div className="h-56 flex flex-col items-center justify-center text-center px-6">
                      <p className="text-sm font-bold text-foreground">No cash-flow data yet</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Add your first income or expense to start tracking your finances.
                      </p>
                    </div>
                  ) : (
                    <div className="h-56 flex items-end justify-between gap-3 pt-6 px-2">
                      {cashFlow.map((item) => (
                        <div key={item.key} className="flex-1 flex flex-col items-center gap-2 group">
                          <div className="w-full flex justify-center items-end gap-1.5 h-44">
                            <div
                              style={{ height: `${(item.income / cashFlowMaximum) * 100}%` }}
                              className="w-1/2 max-w-[20px] bg-violet-600 rounded-t-md group-hover:bg-violet-500 transition-all shadow-sm"
                              title={`Income: ${formatCurrency(item.income)}`}
                            />
                            <div
                              style={{ height: `${(item.expense / cashFlowMaximum) * 100}%` }}
                              className="w-1/2 max-w-[20px] bg-rose-500/80 rounded-t-md group-hover:bg-rose-500 transition-all shadow-sm"
                              title={`Expense: ${formatCurrency(item.expense)}`}
                            />
                          </div>
                          <span className="text-[11px] font-semibold text-muted-foreground">{item.month}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-center gap-6 pt-2 border-t border-border/60 text-xs font-medium">
                    <div className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded-full bg-violet-600" />
                      <span>Income ({transactionsLoading ? '—' : formatCurrency(sixMonthIncome)})</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded-full bg-rose-500" />
                      <span>Expenses ({transactionsLoading ? '—' : formatCurrency(sixMonthExpense)})</span>
                    </div>
                  </div>
                </div>

                {/* AI Budget Alert Widget */}
                <div className="p-6 rounded-3xl border border-border bg-card shadow-sm space-y-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 mb-3">
                      <div className="p-2 rounded-xl bg-violet-500/10 text-violet-500">
                        <Sparkles className="h-5 w-5" />
                      </div>
                      <h2 className="text-base font-bold text-foreground">AI Budget Insights</h2>
                    </div>

                    <div className="space-y-3">
                      <div className="p-3.5 rounded-2xl bg-violet-500/10 border border-violet-500/20 text-xs space-y-1">
                        <p className="font-bold text-violet-600 dark:text-violet-300">
                          {transactionsLoading ? 'Loading your financial activity…' : 'Personalized insights'}
                        </p>
                        <p className="text-muted-foreground leading-relaxed">
                          {transactionsLoading
                            ? 'Your insights will appear once your transactions are ready.'
                            : transactions.length === 0
                              ? 'Add some transactions to unlock personalized insights.'
                              : 'Personalized AI insights are not available yet.'}
                        </p>
                      </div>
                    </div>
                  </div>

                  <button 
                    onClick={() => setActiveTab('ai-assistant')}
                    className="w-full py-2.5 rounded-xl border border-violet-500/30 bg-violet-500/10 hover:bg-violet-500/20 text-violet-600 dark:text-violet-300 text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>Ask AI Assistant</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

              </div>

              {/* Recent Transactions Section */}
              <div className="p-6 rounded-3xl border border-border bg-card shadow-sm space-y-4">
                <div className="flex justify-between items-center">
                  <div>
                    <h2 className="text-base font-bold text-foreground">Recent Activity</h2>
                    <p className="text-xs text-muted-foreground">Latest transactions across all connected accounts</p>
                  </div>
                  <button
                    onClick={() => setActiveTab('transactions')}
                    className="text-xs font-bold text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                  >
                    View All
                  </button>
                </div>

                <div className="overflow-x-auto">
                  {transactionsError && (
                    <p role="alert" className="mb-3 text-xs font-medium text-rose-500">{transactionsError}</p>
                  )}
                  {!transactionsLoading && transactions.length === 0 ? (
                    <div className="py-8 text-center">
                      <p className="text-sm font-bold text-foreground">No transactions yet</p>
                      <p className="mt-1 text-xs text-muted-foreground">Add your first income or expense to see it here.</p>
                    </div>
                  ) : (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-border text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                        <th className="py-3 px-4">Transaction</th>
                        <th className="py-3 px-4">Category</th>
                        <th className="py-3 px-4">Date</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60 text-xs font-medium">
                      {transactions.slice(0, 5).map((tx, idx) => (
                        <tr key={tx.id || idx} className="hover:bg-muted/50 transition-colors">
                          <td className="py-3 px-4 flex items-center gap-3">
                            <span className="text-base">{tx.icon}</span>
                            <span className="font-semibold text-foreground">{tx.name}</span>
                          </td>
                          <td className="py-3 px-4 text-muted-foreground">{tx.category}</td>
                          <td className="py-3 px-4 text-muted-foreground">{tx.date}</td>
                          <td className="py-3 px-4">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              tx.status === 'Completed'
                                ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20'
                                : 'bg-amber-500/10 text-amber-500 border border-amber-500/20'
                            }`}>
                              {tx.status}
                            </span>
                          </td>
                          <td className={`py-3 px-4 text-right font-bold ${
                            tx.amount > 0 ? 'text-emerald-500' : 'text-foreground'
                          }`}>
                            {formatSignedCurrency(tx.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  )}
                </div>
              </div>

            </div>
          )}

          {/* TAB 2: TRANSACTIONS */}
          {activeTab === 'transactions' && (
            <div className="space-y-6 animate-in fade-in duration-300">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-foreground">💳 Transactions</h1>
                  <p className="text-xs text-muted-foreground">Manage and track your income & expenses</p>
                </div>
                <button
                  onClick={openAddTransaction}
                  className="flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-semibold text-white shadow-md shadow-violet-600/30 hover:bg-violet-700 transition-all cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>Add New Transaction</span>
                </button>
              </div>

              {/* Transactions Table Panel */}
              <div className="p-6 rounded-3xl border border-border bg-card shadow-sm space-y-4">
                {transactionsError && (
                  <p role="alert" className="text-xs font-medium text-rose-500">{transactionsError}</p>
                )}
                <div className="flex flex-col sm:flex-row gap-3 justify-between">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Filter by name or category..."
                      className="w-full rounded-xl border border-border bg-muted/40 pl-10 pr-4 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-violet-500 transition-all"
                    />
                  </div>
                  <CustomSelect
                    value={categoryFilter}
                    onChange={setCategoryFilter}
                    options={[
                      { value: 'All', label: 'All Categories', icon: '🔍' },
                      ...transactionCategories,
                    ]}
                    className="w-full sm:w-48"
                  />
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-border text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                        <th className="py-3.5 px-4">Transaction</th>
                        <th className="py-3.5 px-4">Category</th>
                        <th className="py-3.5 px-4">Date</th>
                        <th className="py-3.5 px-4">Status</th>
                        <th className="py-3.5 px-4 text-right">Amount</th>
                        <th className="py-3.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60 text-xs font-medium">
                      {transactionsLoading ? (
                        <tr>
                          <td colSpan={6} className="py-10 text-center text-xs text-muted-foreground">
                            Loading transactions…
                          </td>
                        </tr>
                      ) : transactions.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-10 text-center">
                            <p className="text-sm font-bold text-foreground">No transactions yet</p>
                            <p className="mt-1 text-xs text-muted-foreground">Add your first income or expense to start tracking your money.</p>
                            <button type="button" onClick={openAddTransaction} className="mt-3 text-xs font-bold text-violet-600 hover:text-violet-500">
                              Add Transaction
                            </button>
                          </td>
                        </tr>
                      ) : filteredTransactions.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-10 text-center text-sm font-semibold text-muted-foreground">
                            No matching transactions found.
                          </td>
                        </tr>
                      ) : filteredTransactions.map((tx, idx) => (
                          <tr key={tx.id || idx} className="hover:bg-muted/50 transition-colors">
                            <td className="py-3.5 px-4 flex items-center gap-3">
                              <span className="text-lg">{tx.icon}</span>
                              <span className="font-semibold text-foreground">{formatDisplayLabel(tx.name)}</span>
                            </td>
                            <td className="py-3.5 px-4 text-muted-foreground">{formatDisplayLabel(tx.category)}</td>
                            <td className="py-3.5 px-4 text-muted-foreground">{tx.date}</td>
                            <td className="py-3.5 px-4">
                              <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                                tx.status === 'Completed'
                                  ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20'
                                  : 'bg-amber-500/10 text-amber-500 border border-amber-500/20'
                              }`}>
                                {tx.status}
                              </span>
                            </td>
                            <td className={`py-3.5 px-4 text-right font-bold ${
                              tx.amount > 0 ? 'text-emerald-500' : 'text-foreground'
                            }`}>
                              {formatSignedCurrency(tx.amount)}
                            </td>
                            <td className="relative py-3.5 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => setOpenActionId((current) => current === tx.id ? null : (tx.id ?? null))}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                aria-label={`Actions for ${tx.name}`}
                                aria-expanded={openActionId === tx.id}
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </button>
                              {openActionId === tx.id && (
                                <div className={`absolute right-4 z-30 w-28 rounded-xl border border-border bg-popover p-1.5 text-left shadow-xl ${
                                  idx === filteredTransactions.length - 1 ? 'bottom-11' : 'top-11'
                                }`}>
                                  <button
                                    type="button"
                                    onClick={() => openEditTransaction(tx)}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-popover-foreground hover:bg-muted"
                                  >
                                    <Pencil className="h-3.5 w-3.5" /> Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenActionId(null);
                                      setTransactionMutationError('');
                                      setDeletingTransaction(tx);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" /> Delete
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: BUDGETS */}
          {activeTab === 'budgets' && (
            <div className="space-y-6 animate-in fade-in duration-300">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-foreground">🎯 Budgets & Limits</h1>
                  <p className="text-xs text-muted-foreground">Keep your spending on track with custom target caps</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select value={selectedBudgetMonth} onChange={(event) => setSelectedBudgetMonth(Number(event.target.value))} className="rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-semibold text-foreground focus:outline-none focus:border-violet-500">
                    {MONTH_NAMES.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
                  </select>
                  <input type="number" min="2000" max="2200" value={selectedBudgetYear} onChange={(event) => setSelectedBudgetYear(Number(event.target.value))} className="w-24 rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-semibold text-foreground focus:outline-none focus:border-violet-500" aria-label="Budget year" />
                  <button type="button" onClick={openCreateBudget} className="flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-semibold text-white shadow-md shadow-violet-600/30 hover:bg-violet-700">
                    <Plus className="h-4 w-4" /> Add Budget
                  </button>
                </div>
              </div>

              {budgetsError && <p role="alert" className="text-xs font-medium text-rose-500">{budgetsError}</p>}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {budgetsLoading ? (
                  [0, 1].map((item) => <div key={item} className="h-52 rounded-3xl border border-border bg-card animate-pulse" />)
                ) : budgets.length === 0 ? (
                  <div className="md:col-span-2 p-8 rounded-3xl border border-border bg-card shadow-sm text-center">
                    <p className="text-sm font-bold text-foreground">No budgets configured yet</p>
                    <p className="mt-1 text-xs text-muted-foreground">Set monthly category limits to start tracking your spending.</p>
                    <button type="button" onClick={openCreateBudget} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-semibold text-white">
                      <Plus className="h-4 w-4" /> Create Your First Budget
                    </button>
                  </div>
                ) : budgets.map((budget) => {
                  const percent = budget.amount > 0 ? (budget.spent / budget.amount) * 100 : 0;
                  const statusInfo = getBudgetStatus(percent);
                  const overBudget = Math.max(0, budget.spent - budget.amount);
                  const remaining = Math.max(0, budget.amount - budget.spent);
                  return (
                    <div key={budget.id} className="relative p-6 rounded-3xl border border-border bg-card shadow-sm space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h3 className="text-base font-bold text-foreground">{formatDisplayLabel(budget.category)}</h3>
                          <p className="text-xs text-muted-foreground">{MONTH_NAMES[budget.month - 1]} {budget.year}</p>
                        </div>
                        <div className="relative">
                          <button type="button" onClick={() => setOpenBudgetActionId((current) => current === budget.id ? null : budget.id)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Actions for ${budget.category} budget`}>
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                          {openBudgetActionId === budget.id && (
                            <div className="absolute right-0 top-9 z-30 w-28 rounded-xl border border-border bg-popover p-1.5 shadow-xl">
                              <button type="button" onClick={() => openEditBudget(budget)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold hover:bg-muted"><Pencil className="h-3.5 w-3.5" /> Edit</button>
                              <button type="button" onClick={() => { setOpenBudgetActionId(null); setBudgetMutationError(''); setDeletingBudget(budget); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10"><Trash2 className="h-3.5 w-3.5" /> Delete</button>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-end justify-between gap-3">
                        <p className="text-xs text-muted-foreground"><span className="font-bold text-foreground">{formatCurrency(budget.spent)}</span> spent of {formatCurrency(budget.amount)}</p>
                        <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusInfo.badge}`}>{statusInfo.label}</span>
                      </div>
                      <div className="h-2.5 overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full ${statusInfo.bar}`} style={{ width: `${Math.min(100, percent)}%` }} /></div>
                      <div className="flex justify-between text-xs font-semibold">
                        <span>{percent.toFixed(2).replace(/\.00$/, '')}% used</span>
                        <span className={overBudget > 0 ? 'text-rose-500' : 'text-muted-foreground'}>{overBudget > 0 ? `${formatCurrency(overBudget)} over budget` : `${formatCurrency(remaining)} remaining`}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 4: ANALYTICS */}
          {activeTab === 'analytics' && (
            <div className="space-y-6 animate-in fade-in duration-300">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-foreground">📈 Spending Analytics</h1>
                  <p className="text-xs text-muted-foreground">Real insights from your transactions and budgets</p>
                </div>
                <div className="flex gap-2">
                  <select value={selectedBudgetMonth} onChange={(event) => setSelectedBudgetMonth(Number(event.target.value))} className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground outline-none focus:ring-2 focus:ring-violet-500">
                    {MONTH_NAMES.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
                  </select>
                  <select value={selectedBudgetYear} onChange={(event) => setSelectedBudgetYear(Number(event.target.value))} className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground outline-none focus:ring-2 focus:ring-violet-500">
                    {Array.from({ length: 5 }, (_, index) => currentDate.getFullYear() - 2 + index).map((year) => <option key={year} value={year}>{year}</option>)}
                  </select>
                </div>
              </div>

              {transactionsLoading || budgetsLoading ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  {Array.from({ length: 4 }, (_, index) => <div key={index} className="h-28 animate-pulse rounded-3xl border border-border bg-muted/50" />)}
                </div>
              ) : transactionsError ? (
                <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">Unable to load analytics because transactions could not be loaded.</div>
              ) : analytics.selected.length === 0 ? (
                <div className="rounded-3xl border border-dashed border-border bg-card p-12 text-center shadow-sm">
                  <p className="font-bold text-foreground">No activity for {MONTH_NAMES[selectedBudgetMonth - 1]} {selectedBudgetYear}</p>
                  <p className="mt-2 text-xs text-muted-foreground">Add a transaction for this month to see analytics.</p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    {[
                      ['Total Income', analytics.income, 'text-emerald-500'],
                      ['Total Expense', analytics.expense, 'text-rose-500'],
                      ['Net Savings', analytics.netSavings, analytics.netSavings >= 0 ? 'text-violet-500' : 'text-rose-500'],
                    ].map(([label, amount, color]) => (
                      <div key={String(label)} className="rounded-3xl border border-border bg-card p-5 shadow-sm">
                        <p className="text-xs font-semibold text-muted-foreground">{label}</p>
                        <p className={`mt-2 text-xl font-extrabold ${color}`}>{formatCurrency(Number(amount))}</p>
                      </div>
                    ))}
                    <div className="rounded-3xl border border-border bg-card p-5 shadow-sm">
                      <p className="text-xs font-semibold text-muted-foreground">Savings Rate</p>
                      <p className={`mt-2 text-xl font-extrabold ${analytics.savingsRate >= 0 ? 'text-indigo-500' : 'text-rose-500'}`}>{analytics.savingsRate.toFixed(1)}%</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <div className="rounded-3xl border border-border bg-card p-6 shadow-sm">
                      <h2 className="text-sm font-bold text-foreground">Spending by Category</h2>
                      {analytics.categories.length === 0 ? <p className="mt-8 text-center text-xs text-muted-foreground">No expenses in this period.</p> : (
                        <div className="mt-5 flex flex-col items-center gap-6 sm:flex-row">
                          <div className="flex h-44 w-44 shrink-0 items-center justify-center rounded-full" style={{ background: analyticsDonut }}>
                            <div className="flex h-28 w-28 flex-col items-center justify-center rounded-full bg-card shadow-inner">
                              <span className="text-[10px] text-muted-foreground">Total spent</span>
                              <span className="text-sm font-extrabold text-foreground">{formatCurrency(analytics.expense)}</span>
                            </div>
                          </div>
                          <div className="w-full space-y-3">
                            {analytics.categories.map((category) => (
                              <div key={category.category} className="flex items-center justify-between gap-3 text-xs">
                                <span className="flex min-w-0 items-center gap-2 font-semibold text-foreground"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: category.color }} />{category.category}</span>
                                <span className="whitespace-nowrap text-muted-foreground">{formatCurrency(category.amount)} · {category.percent.toFixed(1)}%</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="rounded-3xl border border-border bg-card p-6 shadow-sm">
                      <div className="flex items-center justify-between"><h2 className="text-sm font-bold text-foreground">Six-Month Cash Flow</h2><span className="text-[10px] text-muted-foreground">Income / Expense</span></div>
                      {analytics.trendMaximum === 0 ? <p className="mt-8 text-center text-xs text-muted-foreground">No cash-flow history available.</p> : (
                        <div className="mt-6 flex h-48 items-end gap-3 border-b border-border px-1">
                          {analytics.trend.map((item) => (
                            <div key={item.key} className="flex h-full flex-1 flex-col justify-end gap-2 text-center">
                              <div className="flex flex-1 items-end justify-center gap-1">
                                <div title={`Income: ${formatCurrency(item.income)}`} className="w-3 rounded-t bg-emerald-500" style={{ height: `${(item.income / analytics.trendMaximum) * 100}%` }} />
                                <div title={`Expense: ${formatCurrency(item.expense)}`} className="w-3 rounded-t bg-rose-500" style={{ height: `${(item.expense / analytics.trendMaximum) * 100}%` }} />
                              </div>
                              <span className="pb-2 text-[10px] font-semibold text-muted-foreground">{item.month}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <div className="rounded-3xl border border-border bg-card p-6 shadow-sm">
                      <h2 className="text-sm font-bold text-foreground">Budget vs Actual</h2>
                      {budgetsError ? <p className="mt-4 text-xs text-destructive">{budgetsError}</p> : budgets.length === 0 ? <p className="mt-4 text-xs text-muted-foreground">No budgets set for this month.</p> : (
                        <div className="mt-5 space-y-4">
                          {budgets.map((budget) => {
                            const percent = budget.amount > 0 ? (budget.spent / budget.amount) * 100 : 0;
                            return <div key={budget.id} className="space-y-2"><div className="flex justify-between gap-3 text-xs"><span className="font-semibold text-foreground">{budget.category}</span><span className="text-muted-foreground">{formatCurrency(budget.spent)} / {formatCurrency(budget.amount)}</span></div><div className="h-2 overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full ${percent > 100 ? 'bg-rose-500' : 'bg-violet-500'}`} style={{ width: `${Math.min(100, percent)}%` }} /></div></div>;
                          })}
                        </div>
                      )}
                    </div>

                    <div className="rounded-3xl border border-border bg-card p-6 shadow-sm">
                      <h2 className="text-sm font-bold text-foreground">Key Metrics</h2>
                      <div className="mt-5 grid grid-cols-2 gap-3">
                        <div className="rounded-2xl bg-muted/50 p-4"><p className="text-[10px] text-muted-foreground">Top category</p><p className="mt-1 text-sm font-bold text-foreground">{analytics.topCategory?.category ?? '—'}</p></div>
                        <div className="rounded-2xl bg-muted/50 p-4"><p className="text-[10px] text-muted-foreground">Largest expense</p><p className="mt-1 text-sm font-bold text-foreground">{formatCurrency(analytics.largestExpense)}</p></div>
                        <div className="rounded-2xl bg-muted/50 p-4"><p className="text-[10px] text-muted-foreground">Average daily spend</p><p className="mt-1 text-sm font-bold text-foreground">{formatCurrency(analytics.averageDailySpend)}</p></div>
                        <div className="rounded-2xl bg-muted/50 p-4"><p className="text-[10px] text-muted-foreground">Expense transactions</p><p className="mt-1 text-sm font-bold text-foreground">{analytics.expenseCount}</p></div>
                      </div>
                      <p className="mt-4 rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground">
                        {analytics.previousExpense === 0 ? 'Not enough historical data for comparison.' : (() => { const change = ((analytics.expense - analytics.previousExpense) / analytics.previousExpense) * 100; return change === 0 ? 'Spending is unchanged from last month.' : `Spending ${change > 0 ? 'increased' : 'decreased'} ${Math.abs(change).toFixed(1)}% from last month.`; })()}
                      </p>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 5: AI INSIGHTS */}
          {activeTab === 'ai-insights' && (
            <div className="space-y-6 animate-in fade-in duration-300">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight text-foreground">
                    <span>🤖 AI Financial Insights</span>
                    <span className="rounded-full border border-violet-500/30 bg-violet-500/20 px-2 py-0.5 font-mono text-xs uppercase text-violet-500">Powered by Spendzy AI</span>
                  </h1>
                  <p className="text-xs text-muted-foreground">Personalized financial insights generated from your spending patterns</p>
                </div>
                <div className="flex gap-2">
                  <select value={selectedBudgetMonth} onChange={(event) => setSelectedBudgetMonth(Number(event.target.value))} className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground outline-none focus:ring-2 focus:ring-violet-500">
                    {MONTH_NAMES.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
                  </select>
                  <select value={selectedBudgetYear} onChange={(event) => setSelectedBudgetYear(Number(event.target.value))} className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground outline-none focus:ring-2 focus:ring-violet-500">
                    {Array.from({ length: 5 }, (_, index) => currentDate.getFullYear() - 2 + index).map((year) => <option key={year} value={year}>{year}</option>)}
                  </select>
                </div>
              </div>

              {!aiInsightsEnabled ? (
                <div className="rounded-3xl border border-dashed border-border bg-card p-12 text-center shadow-sm"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-500"><Sparkles className="h-5 w-5" /></div><h2 className="mt-4 font-bold text-foreground">Personalized AI Insights are disabled</h2><p className="mx-auto mt-2 max-w-md text-xs text-muted-foreground">Enable this preference in Settings when you want Spendzy to generate insights from your recorded financial activity.</p><button type="button" onClick={() => setActiveTab('settings')} className="mt-5 rounded-xl border border-violet-500/25 px-4 py-2.5 text-xs font-bold text-violet-500 hover:bg-violet-500/10">Open Settings</button></div>
              ) : transactionsLoading || budgetsLoading ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2"><div className="h-40 animate-pulse rounded-3xl bg-muted" /><div className="h-40 animate-pulse rounded-3xl bg-muted" /></div>
              ) : transactionsError ? (
                <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">Unable to load financial insights because transactions could not be loaded.</div>
              ) : financialInsights.transactionCount === 0 ? (
                <div className="rounded-3xl border border-dashed border-border bg-card p-12 text-center shadow-sm">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-500"><Sparkles className="h-5 w-5" /></div>
                  <h2 className="mt-4 font-bold text-foreground">No financial insights yet</h2>
                  <p className="mx-auto mt-2 max-w-md text-xs text-muted-foreground">Add a few income and expense transactions to help Spendze understand your financial activity.</p>
                  <button type="button" onClick={openAddTransaction} className="mt-5 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-bold text-white shadow-md hover:bg-violet-700">Add Transaction</button>
                </div>
              ) : (
                <>
                  <div className="rounded-3xl border border-violet-500/30 bg-gradient-to-br from-violet-600/10 to-indigo-600/10 p-6 shadow-sm">
                    <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Financial Health</p>
                        <h2 className="mt-1 text-xl font-extrabold uppercase text-foreground">{financialInsights.summary.health?.replace('-', ' ') ?? 'Not available'}</h2>
                        <p className="mt-2 text-xs text-muted-foreground">{financialInsights.summary.healthReason}</p>
                      </div>
                      <div className="grid grid-cols-2 gap-3 text-right">
                        <div><p className="text-[10px] text-muted-foreground">Savings rate</p><p className="font-bold text-foreground">{financialInsights.summary.savingsRate === null ? '—' : `${financialInsights.summary.savingsRate.toFixed(1)}%`}</p></div>
                        <div><p className="text-[10px] text-muted-foreground">Budget alerts</p><p className="font-bold text-foreground">{financialInsights.summary.budgetsExceeded + financialInsights.summary.budgetsNearLimit}</p></div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {financialInsights.insights.map((insight) => (
                      <div key={insight.id} className={`rounded-3xl border p-5 shadow-sm ${insightStyles[insight.severity]}`}>
                        <div className="flex items-start gap-3"><span className="text-lg" aria-hidden="true">{insightIcons[insight.type]}</span><div className="min-w-0 flex-1"><p className="text-sm font-bold text-foreground">{insight.title}</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{insight.message}</p></div></div>
                        {(insight.metric || insight.action) && <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">{insight.metric && <span className="text-xs font-bold text-foreground">{insight.metric}</span>}{insight.action && <span className="text-[10px] font-semibold text-violet-500">{insight.action}</span>}</div>}
                      </div>
                    ))}
                  </div>

                  <div className="rounded-3xl border border-border bg-card p-6 shadow-sm">
                    <h2 className="text-sm font-bold text-foreground">Monthly Financial Summary</h2>
                    <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                      <div><p className="text-[10px] text-muted-foreground">Income</p><p className="mt-1 text-sm font-bold text-emerald-500">{formatCurrency(financialInsights.summary.monthlyIncome)}</p></div>
                      <div><p className="text-[10px] text-muted-foreground">Expenses</p><p className="mt-1 text-sm font-bold text-rose-500">{formatCurrency(financialInsights.summary.monthlyExpense)}</p></div>
                      <div><p className="text-[10px] text-muted-foreground">Net savings</p><p className="mt-1 text-sm font-bold text-foreground">{formatCurrency(financialInsights.summary.netSavings)}</p></div>
                      <div><p className="text-[10px] text-muted-foreground">Savings rate</p><p className="mt-1 text-sm font-bold text-foreground">{financialInsights.summary.savingsRate === null ? '—' : `${financialInsights.summary.savingsRate.toFixed(1)}%`}</p></div>
                      <div><p className="text-[10px] text-muted-foreground">Top category</p><p className="mt-1 text-sm font-bold text-foreground">{financialInsights.summary.topCategory?.name ?? '—'}</p></div>
                      <div><p className="text-[10px] text-muted-foreground">Near / over budget</p><p className="mt-1 text-sm font-bold text-foreground">{financialInsights.summary.budgetsNearLimit} / {financialInsights.summary.budgetsExceeded}</p></div>
                    </div>
                  </div>
                </>
              )}
              <p className="text-center text-[10px] text-muted-foreground">Spendze insights are informational and based on your recorded activity. They are not financial advice.</p>
            </div>
          )}

          {/* TAB 6: PREDICTIONS */}
          {activeTab === 'predictions' && (
            <div className="space-y-6 animate-in fade-in duration-300">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div><h1 className="text-2xl font-bold tracking-tight text-foreground">🔮 Predictive Forecasting</h1><p className="text-xs text-muted-foreground">Data-driven projections based on your recorded financial activity</p></div>
                <div className="flex gap-2">
                  <select value={selectedBudgetMonth} onChange={(event) => setSelectedBudgetMonth(Number(event.target.value))} className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground outline-none focus:ring-2 focus:ring-violet-500">{MONTH_NAMES.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}</select>
                  <select value={selectedBudgetYear} onChange={(event) => setSelectedBudgetYear(Number(event.target.value))} className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground outline-none focus:ring-2 focus:ring-violet-500">{Array.from({ length: 5 }, (_, index) => currentDate.getFullYear() - 2 + index).map((year) => <option key={year} value={year}>{year}</option>)}</select>
                </div>
              </div>

              {!predictionsEnabled ? (
                <div className="rounded-3xl border border-dashed border-border bg-card p-12 text-center shadow-sm"><h2 className="font-bold text-foreground">Predictive Forecasting is disabled</h2><p className="mx-auto mt-2 max-w-md text-xs text-muted-foreground">Enable forecasting in Settings to view projections based on your recorded activity.</p><button type="button" onClick={() => setActiveTab('settings')} className="mt-5 rounded-xl border border-violet-500/25 px-4 py-2.5 text-xs font-bold text-violet-500 hover:bg-violet-500/10">Open Settings</button></div>
              ) : transactionsLoading || budgetsLoading ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }, (_, index) => <div key={index} className="h-28 animate-pulse rounded-3xl bg-muted" />)}</div>
              ) : transactionsError ? (
                <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">Unable to calculate forecasts because transactions could not be loaded.</div>
              ) : !forecast.isCurrentMonth ? (
                <div className="rounded-3xl border border-border bg-card p-10 text-center shadow-sm">
                  <p className="font-bold text-foreground">{forecast.isPastMonth ? 'This month is complete' : 'Forecasting is not available for a future month'}</p>
                  <p className="mt-2 text-xs text-muted-foreground">{forecast.isPastMonth ? `Forecasting is available for the current month. Actual recorded spending for this period was ${formatCurrency(forecast.currentExpense)}.` : 'Select the current month to build a projection from recorded activity.'}</p>
                </div>
              ) : !forecast.hasForecastData ? (
                <div className="rounded-3xl border border-dashed border-border bg-card p-12 text-center shadow-sm"><h2 className="font-bold text-foreground">Not enough data to forecast yet</h2><p className="mx-auto mt-2 max-w-md text-xs text-muted-foreground">Add several expense transactions throughout the month to start building spending projections.</p><button type="button" onClick={openAddTransaction} className="mt-5 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-violet-700">Add Transaction</button></div>
              ) : (
                <>
                  <div className="flex flex-col gap-3 rounded-3xl border border-violet-500/25 bg-violet-500/5 p-5 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Forecast confidence</p><p className="mt-1 text-lg font-extrabold uppercase text-foreground">{forecast.confidence}</p><p className="mt-1 text-xs text-muted-foreground">{forecast.confidenceReason}</p></div><div className="shrink-0 text-left sm:text-right"><p className="text-xs font-semibold text-foreground">{forecast.daysElapsed} days elapsed</p><p className="text-xs text-muted-foreground">{forecast.daysRemaining} days remaining</p></div></div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <div className="rounded-3xl border border-border bg-card p-5 shadow-sm"><p className="text-xs text-muted-foreground">Projected Spending</p><p className="mt-2 text-xl font-extrabold text-rose-500">{formatCurrency(forecast.projectedExpense)}</p><p className="mt-1 text-[10px] text-muted-foreground">Current: {formatCurrency(forecast.currentExpense)}</p></div>
                    <div className="rounded-3xl border border-border bg-card p-5 shadow-sm"><p className="text-xs text-muted-foreground">Projected Income</p><p className="mt-2 text-xl font-extrabold text-emerald-500">{formatCurrency(forecast.projectedIncome)}</p><p className="mt-1 text-[10px] text-muted-foreground">Based only on income recorded so far</p></div>
                    <div className="rounded-3xl border border-border bg-card p-5 shadow-sm"><p className="text-xs text-muted-foreground">Projected Net Savings</p><p className={`mt-2 text-xl font-extrabold ${forecast.projectedSavings >= 0 ? 'text-violet-500' : 'text-rose-500'}`}>{formatCurrency(forecast.projectedSavings)}</p><p className="mt-1 text-[10px] text-muted-foreground">Estimated income minus spending</p></div>
                    <div className="rounded-3xl border border-border bg-card p-5 shadow-sm"><p className="text-xs text-muted-foreground">Projected Savings Rate</p><p className="mt-2 text-xl font-extrabold text-indigo-500">{forecast.projectedSavingsRate === null ? '—' : `${forecast.projectedSavingsRate.toFixed(1)}%`}</p><p className="mt-1 text-[10px] text-muted-foreground">Requires recorded income</p></div>
                  </div>

                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <div className="rounded-3xl border border-border bg-card p-6 shadow-sm"><h2 className="text-sm font-bold text-foreground">Spending Pace</h2><div className="mt-5 space-y-3 text-xs">{[['Current spending', formatCurrency(forecast.currentExpense)], ['Average daily spending', `${formatCurrency(forecast.averageDailyExpense)}/day`], ['Days elapsed', String(forecast.daysElapsed)], ['Days remaining', String(forecast.daysRemaining)], ['Projected remaining', formatCurrency(Math.max(0, forecast.projectedExpense - forecast.currentExpense))]].map(([label, value]) => <div key={label} className="flex justify-between gap-3 border-b border-border/60 pb-2"><span className="text-muted-foreground">{label}</span><span className="font-bold text-foreground">{value}</span></div>)}</div><p className="mt-4 text-[10px] text-muted-foreground">Based on your current average daily spending pace.</p></div>
                    <div className="rounded-3xl border border-border bg-card p-6 shadow-sm"><h2 className="text-sm font-bold text-foreground">Current vs Projected Spending</h2><div className="mt-6 space-y-4">{[['Current', forecast.currentExpense, 'bg-violet-400'], ['Projected', forecast.projectedExpense, 'bg-rose-500'], ['Recorded income', forecast.recordedIncome, 'bg-emerald-500']].map(([label, amount, color]) => { const value = Number(amount); const maximum = Math.max(forecast.projectedExpense, forecast.recordedIncome, 1); return <div key={String(label)}><div className="mb-1 flex justify-between text-xs"><span className="text-muted-foreground">{label}</span><span className="font-bold text-foreground">{formatCurrency(value)}</span></div><div className="h-3 overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full ${color}`} style={{ width: `${(value / maximum) * 100}%` }} /></div></div>; })}</div>{forecast.recentMonthlyAverage !== null && <p className="mt-5 text-[10px] text-muted-foreground">Recent monthly average: {formatCurrency(forecast.recentMonthlyAverage)} from {forecast.historicalMonthsUsed} available prior {forecast.historicalMonthsUsed === 1 ? 'month' : 'months'}.</p>}</div>
                  </div>

                  <div className="rounded-3xl border border-border bg-card p-6 shadow-sm"><h2 className="text-sm font-bold text-foreground">Category & Budget Forecasts</h2><p className="mt-1 text-[10px] text-muted-foreground">Projected based on current spending pace.</p><div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">{forecast.categoryForecasts.map((category) => <div key={category.category} className="rounded-2xl border border-border bg-muted/20 p-4"><div className="flex items-start justify-between gap-3"><p className="text-sm font-bold text-foreground">{category.category}</p>{category.risk && <span className={`rounded-full px-2 py-1 text-[9px] font-bold uppercase ${category.risk === 'on-track' ? 'bg-emerald-500/10 text-emerald-500' : category.risk === 'at-risk' ? 'bg-amber-500/10 text-amber-500' : 'bg-rose-500/10 text-rose-500'}`}>{budgetRiskLabels[category.risk]}</span>}</div><div className="mt-3 grid grid-cols-3 gap-2 text-[10px]"><div><p className="text-muted-foreground">Current</p><p className="font-bold text-foreground">{formatCurrency(category.current)}</p></div><div><p className="text-muted-foreground">Projected</p><p className="font-bold text-foreground">{formatCurrency(category.projected)}</p></div><div><p className="text-muted-foreground">Budget</p><p className="font-bold text-foreground">{category.budget === undefined ? '—' : formatCurrency(category.budget)}</p></div></div>{category.budget !== undefined && <p className="mt-3 border-t border-border pt-3 text-[10px] text-muted-foreground">{category.risk === 'already-exceeded' ? 'This budget has already been exceeded.' : `To stay within budget, average no more than approximately ${formatCurrency(category.safeDailySpend ?? 0)}/day for the rest of the month.`}</p>}</div>)}</div></div>

                  <div className="rounded-3xl border border-border bg-card p-5 shadow-sm"><h2 className="text-sm font-bold text-foreground">How this forecast is calculated</h2><p className="mt-2 text-xs leading-relaxed text-muted-foreground">Spendze estimates month-end expenses from your average daily spending recorded so far. Income projections use recorded income and do not assume future deposits. Confidence reflects activity days, transaction volume, and available history—not a random score. Early-month projections can change substantially.</p></div>
                </>
              )}
              <p className="text-center text-[10px] text-muted-foreground">Forecasts are estimates based on recorded activity and may differ from actual future spending. They are not financial advice.</p>
            </div>
          )}

          {/* TAB 7: AI ASSISTANT */}
          {activeTab === 'ai-assistant' && (
            <div className="h-[calc(100vh-8rem)] flex flex-col rounded-3xl border border-border bg-card shadow-sm overflow-hidden animate-in fade-in duration-300">
              {/* Header */}
              <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/30 p-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-md"><Bot className="h-5 w-5" /></div>
                  <div>
                    <h2 className="text-sm font-bold text-foreground">Spendzy AI Assistant</h2>
                    <span className="flex items-center gap-1 text-[11px] font-medium text-emerald-500"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />Active & ready</span>
                  </div>
                </div>
                <button type="button" onClick={handleNewChat} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-[10px] font-semibold text-muted-foreground transition-colors hover:border-violet-500/30 hover:text-violet-500" aria-label="Start a new chat"><RotateCcw className="h-3.5 w-3.5" />New Chat</button>
              </div>

              {/* Message List */}
              <div ref={chatMessagesRef} role="log" aria-live="polite" aria-relevant="additions" className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
                {chatMessages.length === 0 && (
                  <>
                    <div className="flex items-start gap-3"><div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-xs">🤖</div><div className="max-w-md rounded-2xl rounded-tl-none border border-border bg-muted/80 p-4 text-xs leading-relaxed text-foreground">{transactions.length > 0 ? 'Hi! I can help you understand your spending, income, budgets, and forecasts. What would you like to know?' : 'Hi! Want to plan a budget or add your first expense? You can ask me where to start.'}</div></div>
                    <p className="pl-11 text-[11px] text-muted-foreground">Ask Spendzy about your spending, budgets, savings, or financial trends.</p>
                    <div className="flex flex-wrap gap-2 pl-11">
                      {['Did I add anything today?', 'How much did I spend this month?', 'Where am I spending the most?', 'Check my budgets'].map((suggestion) => <button key={suggestion} type="button" onClick={() => submitChatQuestion(suggestion)} disabled={transactionsLoading || budgetsLoading} className="rounded-full border border-violet-500/25 bg-violet-500/5 px-3 py-2 text-[10px] font-semibold text-violet-500 hover:bg-violet-500/10 disabled:cursor-not-allowed disabled:opacity-50">{suggestion}</button>)}
                    </div>
                  </>
                )}
                {chatMessages.map((msg, idx) => (
                  <div 
                    key={idx}
                    className={`flex items-start gap-3 ${msg.sender === 'user' ? 'flex-row-reverse' : ''}`}
                  >
                    <div className={`h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                      msg.sender === 'user'
                        ? 'bg-violet-600 text-white'
                        : 'bg-muted text-foreground border border-border'
                    }`}>
                      {msg.sender === 'user' ? userInitials : '🤖'}
                    </div>
                    <div className={`max-w-[85%] break-words whitespace-pre-line sm:max-w-md rounded-2xl p-4 text-xs leading-relaxed ${
                      msg.sender === 'user'
                        ? 'bg-violet-600 text-white rounded-tr-none shadow-md'
                        : 'bg-muted/80 text-foreground border border-border rounded-tl-none'
                    }`}>
                      {msg.sender === 'ai' ? renderAssistantText(msg.text) : msg.text}
                    </div>
                  </div>
                ))}
                {chatThinking && <div className="flex items-start gap-3"><div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-xs">🤖</div><div className="flex items-center gap-1.5 rounded-2xl rounded-tl-none border border-border bg-muted/80 px-4 py-3" aria-label="Spendzy is typing"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground" /><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground" style={{ animationDelay: '100ms' }} /><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground" style={{ animationDelay: '200ms' }} /></div></div>}
              </div>

              {/* Chat Input */}
              <form onSubmit={handleSendChatMessage} className="p-4 border-t border-border bg-card flex gap-2">
                <textarea
                  rows={1}
                  maxLength={1000}
                  aria-label="Message Spendzy"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submitChatQuestion(chatInput); } }}
                  placeholder="Ask Spendzy AI anything about your money flow..."
                  className="max-h-24 flex-1 resize-none rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
                />
                <button
                  type="submit"
                  disabled={!chatInput.trim() || chatThinking || transactionsLoading || budgetsLoading}
                  className="flex cursor-pointer items-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-bold text-white shadow-md transition-colors hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>Send</span>
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>
          )}

          {/* TAB 8: SETTINGS */}
          {activeTab === 'settings' && (
            <div className="space-y-6 animate-in fade-in duration-300">
              <section className="rounded-3xl border border-border bg-card p-6 shadow-sm">
                <h2 className="mb-3 text-sm font-bold text-foreground">Linked sign-in accounts</h2>
                <div className="max-w-md"><SocialLoginButtons linking /></div>
              </section>
              <div className="flex items-end justify-between gap-4">
                <div><h1 className="text-2xl font-bold tracking-tight text-foreground">⚙️ Settings & Preferences</h1><p className="text-xs text-muted-foreground">Manage your Spendzy account and preferences</p></div>
                <p aria-live="polite" className={`text-xs font-semibold text-emerald-500 transition-opacity ${preferenceFeedback ? 'opacity-100' : 'opacity-0'}`}>{preferenceFeedback || 'Preference saved'}</p>
              </div>

              <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                <section className="rounded-3xl border border-border bg-card p-6 shadow-sm">
                  <div className="mb-5"><h2 className="text-sm font-bold text-foreground">👤 Profile</h2><p className="mt-1 text-xs text-muted-foreground">Your authenticated Spendzy account information</p></div>
                  <div className="space-y-4">
                    <div><label htmlFor="settings-name" className="mb-1.5 block text-xs font-semibold text-muted-foreground">Full Name</label><input id="settings-name" value={user?.name ?? ''} readOnly className="w-full rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-foreground outline-none" /></div>
                    <div><label htmlFor="settings-email" className="mb-1.5 block text-xs font-semibold text-muted-foreground">Email</label><input id="settings-email" type="email" value={user?.email ?? ''} readOnly className="w-full rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-foreground outline-none" /></div>
                    <p className="text-[10px] text-muted-foreground">Read-only — profile editing is not currently supported by the account API.</p>
                  </div>
                </section>

                <section className="rounded-3xl border border-border bg-card p-6 shadow-sm">
                  <div className="mb-5"><h2 className="text-sm font-bold text-foreground">🎨 Appearance</h2><p className="mt-1 text-xs text-muted-foreground">Choose how Spendzy looks on this device</p></div>
                  <div className="grid grid-cols-2 gap-3" role="group" aria-label="Theme mode">
                    {(['light', 'dark'] as const).map((theme) => <button key={theme} type="button" aria-pressed={mode === theme} onClick={() => { if (mode !== theme) onToggleMode?.(); localStorage.setItem('spendzy_theme', theme); showPreferenceSaved(); }} className={`rounded-2xl border p-4 text-left transition-colors focus:outline-none focus:ring-2 focus:ring-violet-500 ${mode === theme ? 'border-violet-500 bg-violet-500/10 text-violet-500' : 'border-border bg-muted/30 text-muted-foreground hover:text-foreground'}`}><span className="block text-lg">{theme === 'light' ? '☀️' : '🌙'}</span><span className="mt-2 block text-xs font-bold">{theme === 'light' ? 'Light Mode' : 'Dark Mode'}</span></button>)}
                  </div>
                  <p className="mt-4 text-[10px] text-muted-foreground">This is the same theme setting used by the sidebar control.</p>
                </section>

                <section className="rounded-3xl border border-border bg-card p-6 shadow-sm">
                  <div className="mb-5"><h2 className="text-sm font-bold text-foreground">💳 Financial Preferences</h2><p className="mt-1 text-xs text-muted-foreground">Set your preferred financial display and defaults</p></div>
                  <div className="space-y-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-xs font-bold text-foreground">Currency</p><p className="text-[10px] text-muted-foreground">Display formatting only; stored monetary values are not converted.</p></div><CustomSelect value={currency} onChange={(value) => { setCurrency(value as CurrencyCode); showPreferenceSaved(); }} options={[{ value: 'INR', label: 'INR (₹)', icon: '₹' }, { value: 'USD', label: 'USD ($)', icon: '💵' }, { value: 'EUR', label: 'EUR (€)', icon: '💶' }, { value: 'GBP', label: 'GBP (£)', icon: '💷' }]} className="w-full sm:w-40" /></div>
                    <div className="border-t border-border pt-4"><label htmlFor="default-transaction-type" className="text-xs font-bold text-foreground">Default Transaction Type</label><p className="mb-2 text-[10px] text-muted-foreground">Used when opening the Add Transaction form.</p><select id="default-transaction-type" value={defaultTransactionType} onChange={(event) => { const value = event.target.value as 'expense' | 'income'; setDefaultTransactionType(value); localStorage.setItem(DEFAULT_TRANSACTION_TYPE_KEY, value); showPreferenceSaved(); }} className="w-full rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-violet-500"><option value="expense">Expense</option><option value="income">Income</option></select></div>
                  </div>
                </section>

                <section className="rounded-3xl border border-border bg-card p-6 shadow-sm">
                  <div className="mb-2"><h2 className="text-sm font-bold text-foreground">✨ AI Preferences</h2><p className="mt-1 text-xs text-muted-foreground">Control personalized financial analysis features</p></div>
                  <div className="divide-y divide-border">
                    <div className="flex items-center justify-between gap-4 py-4"><div><p className="text-xs font-bold text-foreground">Personalized AI Insights</p><p className="text-[10px] text-muted-foreground">Allow Spendzy to generate insights from your financial activity.</p></div><PreferenceToggle label="Personalized AI Insights" checked={aiInsightsEnabled} onChange={(value) => saveBooleanPreference(AI_INSIGHTS_ENABLED_KEY, value, setAiInsightsEnabled)} /></div>
                    <div className="flex items-center justify-between gap-4 py-4"><div><p className="text-xs font-bold text-foreground">Predictive Forecasting</p><p className="text-[10px] text-muted-foreground">Enable spending and savings forecasts based on your recorded data.</p></div><PreferenceToggle label="Predictive Forecasting" checked={predictionsEnabled} onChange={(value) => saveBooleanPreference(PREDICTIONS_ENABLED_KEY, value, setPredictionsEnabled)} /></div>
                  </div>
                </section>

                <section className="rounded-3xl border border-border bg-card p-6 shadow-sm">
                  <div className="mb-2"><h2 className="text-sm font-bold text-foreground">🔔 Notifications</h2><p className="mt-1 text-xs text-muted-foreground">Choose which in-app budget alerts you want</p></div>
                  <div className="divide-y divide-border">
                    <div className="flex items-center justify-between gap-4 py-4"><div><p className="text-xs font-bold text-foreground">Budget Warning</p><p className="text-[10px] text-muted-foreground">Notify me when a budget reaches 80%.</p></div><PreferenceToggle label="Budget Warning notifications" checked={budgetWarningEnabled} onChange={(value) => saveBooleanPreference(BUDGET_WARNING_ENABLED_KEY, value, setBudgetWarningEnabled)} /></div>
                    <div className="flex items-center justify-between gap-4 py-4"><div><p className="text-xs font-bold text-foreground">Budget Exceeded</p><p className="text-[10px] text-muted-foreground">Notify me when a budget reaches or exceeds 100%.</p></div><PreferenceToggle label="Budget Exceeded notifications" checked={budgetExceededEnabled} onChange={(value) => saveBooleanPreference(BUDGET_EXCEEDED_ENABLED_KEY, value, setBudgetExceededEnabled)} /></div>
                  </div>
                  <p className="text-[10px] text-muted-foreground">Preferences are saved locally. Email, SMS, and push delivery are not enabled.</p>
                </section>

                <section className="rounded-3xl border border-border bg-card p-6 shadow-sm">
                  <div className="mb-5"><h2 className="text-sm font-bold text-foreground">🔐 Account & Session</h2><p className="mt-1 text-xs text-muted-foreground">Manage your current session and navigation</p></div>
                  <div className="flex flex-col gap-3 sm:flex-row"><button type="button" onClick={onLogout ?? onExitDashboard} className="flex-1 rounded-xl border border-border bg-muted px-4 py-2.5 text-xs font-semibold text-foreground hover:bg-muted/80">Logout</button><button type="button" onClick={onReturnToLanding ?? onExitDashboard} className="flex-1 rounded-xl border border-violet-500/25 bg-violet-500/5 px-4 py-2.5 text-xs font-semibold text-violet-500 hover:bg-violet-500/10">Return to Landing Page</button></div>
                  <p className="mt-4 text-[10px] text-muted-foreground">Neither action changes transactions, budgets, or other financial records.</p>
                </section>
              </div>
            </div>
          )}

        </main>
      </div>

      {monthlySetupFeedback && (
        <div role="status" aria-live="polite" className="fixed bottom-5 right-5 z-[60] max-w-sm rounded-2xl border border-emerald-500/25 bg-card px-4 py-3 text-xs font-semibold text-emerald-600 shadow-xl dark:text-emerald-400">
          {monthlySetupFeedback}
        </div>
      )}

      {showMonthlySetup && (
        <MonthlySetupModal
          onClose={() => setShowMonthlySetup(false)}
          onSaved={handleMonthlySetupSaved}
        />
      )}

      {/* Add/Edit Transaction Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div className="w-full max-w-md p-6 rounded-3xl border border-border bg-card shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-foreground">
                {editingTransaction ? 'Edit Transaction' : 'Add New Transaction'}
              </h2>
              <button type="button" onClick={closeTransactionModal} disabled={isSavingTransaction} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50" aria-label="Close transaction form">
                <X className="h-4 w-4" />
              </button>
            </div>

            {transactionMutationError && (
              <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-xs font-medium text-destructive">
                {transactionMutationError}
              </p>
            )}

            <form onSubmit={handleSaveTransaction} className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-muted-foreground block mb-1">Title</label>
                <input
                  type="text"
                  required
                  value={newTx.name}
                  onChange={(e) => setNewTx({ ...newTx, name: e.target.value })}
                  placeholder="e.g. Grocery Shopping"
                  className="w-full rounded-xl border border-border bg-muted/40 px-3.5 py-2 text-xs text-foreground focus:outline-none focus:border-violet-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">Amount ({currency})</label>
                  <input
                   type="number"
                    min="0"
                    step="0.01"
                    required
                    value={newTx.amount}
                    onChange={(e) => setNewTx({ ...newTx, amount: e.target.value })}
                    placeholder="99.99"
                    className="w-full rounded-xl border border-border bg-muted/40 px-3.5 py-2 text-xs text-foreground focus:outline-none focus:border-violet-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">Type</label>
                  <select
                    value={newTx.type}
                    onChange={(e) => {
                      const type = e.target.value as TransactionFormState['type'];
                      const compatibleCategories = type === 'income'
                        ? ['Income', ...transactions.filter((transaction) => getTransactionType(transaction) === 'income').map((transaction) => transaction.category)]
                        : [...DEFAULT_CATEGORIES.filter((category) => category !== 'Income'), ...transactions.filter((transaction) => getTransactionType(transaction) === 'expense').map((transaction) => transaction.category)];
                      const categoryIsCompatible = compatibleCategories.some(
                        (category) => category.toLowerCase() === newTx.category.toLowerCase(),
                      );
                      setNewTx({
                        ...newTx,
                        type,
                        category: categoryIsCompatible ? newTx.category : type === 'income' ? 'Income' : 'Groceries',
                      });
                    }}
                    className="w-full rounded-xl border border-border bg-muted/40 px-3.5 py-2 text-xs text-foreground focus:outline-none focus:border-violet-500"
                  >
                    <option value="expense">Expense (-)</option>
                    <option value="income">Income (+)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-muted-foreground block mb-1">Category</label>
                  <CustomSelect
                    value={newTx.category}
                    onChange={(val) => setNewTx({ ...newTx, category: val })}
                    options={modalTransactionCategories}
                  />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeTransactionModal}
                  disabled={isSavingTransaction}
                  className="flex-1 py-2.5 rounded-xl border border-border bg-muted text-xs font-semibold text-foreground hover:bg-muted/80 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingTransaction}
                  className="flex-1 py-2.5 rounded-xl bg-violet-600 text-white text-xs font-bold shadow-md shadow-violet-600/30 hover:bg-violet-700 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSavingTransaction ? 'Saving...' : editingTransaction ? 'Save Changes' : 'Save Transaction'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      {deletingTransaction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div role="dialog" aria-modal="true" aria-labelledby="delete-transaction-title" className="w-full max-w-sm rounded-3xl border border-border bg-card p-6 shadow-2xl">
            <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
              <Trash2 className="h-5 w-5" />
            </div>
            <h2 id="delete-transaction-title" className="text-lg font-bold text-foreground">Delete transaction?</h2>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              Are you sure you want to delete “{deletingTransaction.name}”? This action cannot be undone.
            </p>
            {transactionMutationError && (
              <p role="alert" className="mt-3 rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-xs font-medium text-destructive">
                {transactionMutationError}
              </p>
            )}
            <div className="mt-6 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!isDeletingTransaction) {
                    setDeletingTransaction(null);
                    setTransactionMutationError('');
                  }
                }}
                disabled={isDeletingTransaction}
                className="flex-1 rounded-xl border border-border bg-muted py-2.5 text-xs font-semibold text-foreground hover:bg-muted/80 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteTransaction}
                disabled={isDeletingTransaction}
                className="flex-1 rounded-xl bg-destructive py-2.5 text-xs font-bold text-destructive-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isDeletingTransaction ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showBudgetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-foreground">{editingBudget ? 'Edit Budget' : 'Add Budget'}</h2>
              <button type="button" onClick={() => !isSavingBudget && setShowBudgetModal(false)} disabled={isSavingBudget} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted" aria-label="Close budget form"><X className="h-4 w-4" /></button>
            </div>
            {budgetMutationError && <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-xs font-medium text-destructive">{budgetMutationError}</p>}
            <form onSubmit={handleSaveBudget} className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-muted-foreground block mb-1">Category</label>
                <CustomSelect value={budgetForm.category} onChange={(category) => setBudgetForm((current) => ({ ...current, category }))} options={BUDGET_CATEGORIES} />
              </div>
              <div>
                <label className="text-xs font-semibold text-muted-foreground block mb-1">Monthly Limit (INR)</label>
                <input type="number" min="0.01" step="0.01" required value={budgetForm.amount} onChange={(event) => setBudgetForm((current) => ({ ...current, amount: event.target.value }))} className="w-full rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-foreground focus:outline-none focus:border-violet-500" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">Month</label>
                  <select value={budgetForm.month} onChange={(event) => setBudgetForm((current) => ({ ...current, month: Number(event.target.value) }))} className="w-full rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-foreground focus:outline-none focus:border-violet-500">
                    {MONTH_NAMES.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-muted-foreground block mb-1">Year</label>
                  <input type="number" min="2000" max="2200" required value={budgetForm.year} onChange={(event) => setBudgetForm((current) => ({ ...current, year: Number(event.target.value) }))} className="w-full rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-foreground focus:outline-none focus:border-violet-500" />
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => !isSavingBudget && setShowBudgetModal(false)} disabled={isSavingBudget} className="flex-1 rounded-xl border border-border bg-muted py-2.5 text-xs font-semibold text-foreground disabled:opacity-60">Cancel</button>
                <button type="submit" disabled={isSavingBudget} className="flex-1 rounded-xl bg-violet-600 py-2.5 text-xs font-bold text-white shadow-md shadow-violet-600/30 disabled:opacity-60">{isSavingBudget ? 'Saving...' : editingBudget ? 'Save Changes' : 'Create Budget'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deletingBudget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div role="dialog" aria-modal="true" aria-labelledby="delete-budget-title" className="w-full max-w-sm rounded-3xl border border-border bg-card p-6 shadow-2xl">
            <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-destructive/10 text-destructive"><Trash2 className="h-5 w-5" /></div>
            <h2 id="delete-budget-title" className="text-lg font-bold text-foreground">Delete budget?</h2>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Are you sure you want to delete the {deletingBudget.category} budget for {MONTH_NAMES[deletingBudget.month - 1]} {deletingBudget.year}?</p>
            <p className="mt-2 text-xs font-semibold text-foreground">This will remove the budget limit only. Your transactions will NOT be deleted.</p>
            {budgetMutationError && <p role="alert" className="mt-3 rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-xs font-medium text-destructive">{budgetMutationError}</p>}
            <div className="mt-6 flex gap-2">
              <button type="button" onClick={() => !isDeletingBudget && setDeletingBudget(null)} disabled={isDeletingBudget} className="flex-1 rounded-xl border border-border bg-muted py-2.5 text-xs font-semibold text-foreground disabled:opacity-60">Cancel</button>
              <button type="button" onClick={handleDeleteBudget} disabled={isDeletingBudget} className="flex-1 rounded-xl bg-destructive py-2.5 text-xs font-bold text-destructive-foreground disabled:opacity-60">{isDeletingBudget ? 'Deleting...' : 'Delete'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
