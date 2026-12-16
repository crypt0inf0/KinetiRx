import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Coins,
  Download,
  Plus,
  Receipt,
  Search,
  Trash2,
  Vault,
  Wallet,
} from 'lucide-react';
import { ExpenseRecord, InvoiceConfig } from '../../types';
import { exportToCSV } from '../../utils/exportCsv';
import { getTodayISODate } from '../../utils/dateUtils';
import { getCurrencySymbol } from '../../utils/currency';
import { SearchClearButton } from '../SearchClearButton';
import { useVirtualizedRows } from '../../hooks/useVirtualizedRows';

interface ExpensesTabProps {
  invoiceConfig?: InvoiceConfig;
  expenses: ExpenseRecord[];
  setExpenses?: React.Dispatch<React.SetStateAction<ExpenseRecord[]>>;
  onOpenAddExpenseModal: () => void;
}

export const ExpensesTab: React.FC<ExpensesTabProps> = ({
  invoiceConfig,
  expenses,
  setExpenses,
  onOpenAddExpenseModal,
}) => {
  const currencySymbol = getCurrencySymbol(invoiceConfig?.currency);
  const today = getTodayISODate();
  const [search, setSearch] = useState('');
  const [selectedCat, setSelectedCat] = useState('all');
  const [selectedDate, setSelectedDate] = useState('');

  const expenseSearchIndex = useMemo(
    () =>
      expenses.map(expense => ({
        expense,
        description: expense.desc.toLowerCase(),
        category: expense.cat.toLowerCase(),
      })),
    [expenses]
  );
  const filtered = useMemo(() => {
    const query = search.toLowerCase();
    return expenseSearchIndex
      .filter(({ expense, description, category }) => {
        const matchSearch =
          description.includes(query) ||
          category.includes(query) ||
          expense.date.includes(query);
        const matchCat = selectedCat === 'all' || expense.cat === selectedCat;
        const matchDate = !selectedDate || expense.date === selectedDate;
        return matchSearch && matchCat && matchDate;
      })
      .map(({ expense }) => expense);
  }, [expenseSearchIndex, search, selectedCat, selectedDate]);
  const totalExpenseSum = useMemo(
    () => expenses.reduce((sum, e) => sum + (Number(e.amt) || 0), 0),
    [expenses]
  );
  const todayExpensesSum = useMemo(
    () =>
      expenses
        .filter(e => e.date === today)
        .reduce((sum, e) => sum + (Number(e.amt) || 0), 0),
    [expenses, today]
  );
  const virtualRows = useVirtualizedRows<ExpenseRecord>(filtered, {
    rowHeight: 72,
    maxHeight: 560,
    headerHeight: 44,
  });

  const handleExportCSV = () => {
    exportToCSV(
      'daily_expenditures_register',
      ['Date', 'Expense Category', 'Description', 'Amount (INR)'],
      filtered.map(e => [e.date, e.cat, e.desc, Number(e.amt).toFixed(2)])
    );
  };

  const handleDeleteExpense = (id: string, amt: number) => {
    if (!confirm('Are you sure you want to remove this expense record?')) return;
    if (setExpenses) {
      setExpenses(prev => prev.filter(e => e.id !== id));
    }
  };

  return (
    <div className="space-y-6">
      <div className="p-6 rounded-3xl bg-surface backdrop-blur-xl border border-border shadow-xl flex justify-between items-center flex-wrap gap-4 text-text">
        <div>
          <h3 className="text-base font-bold text-text flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-orange-500/20 border border-orange-500/30 flex items-center justify-center text-orange-600 dark:text-orange-400">
              <Wallet className="w-4 h-4" />
            </div>
            <span>Daily Expenditure Register</span>
          </h3>
          <p className="text-xs text-text-muted mt-1">
            Log sample transport fare, staff daily wage, clinic maintenance, refreshments & misc expenses. Automatically synchronizes with Daily Sales Register.
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="bg-orange-500/20 border border-orange-500/30 px-3.5 py-2 rounded-2xl text-xs font-bold text-orange-700 dark:text-orange-300 backdrop-blur-md">
            Today's Logged: <span className="font-mono text-sm text-orange-800 dark:text-orange-200">{currencySymbol} {todayExpensesSum.toFixed(2)}</span>
          </div>

          <div className="bg-surface border border-border px-3.5 py-2 rounded-2xl text-xs font-bold text-text-muted backdrop-blur-md">
            All-Time Total: <span className="font-mono text-sm text-text">{currencySymbol} {totalExpenseSum.toFixed(2)}</span>
          </div>

          <button
            onClick={handleExportCSV}
            className="bg-emerald-600 hover:bg-emerald-500 text-text font-bold px-3.5 py-2 rounded-2xl text-xs flex items-center gap-1.5 shadow-lg transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>

          <button
            id="btn-log-expense"
            onClick={onOpenAddExpenseModal}
            className="bg-orange-600 hover:bg-orange-500 text-text px-4 py-2 rounded-2xl text-xs font-bold flex items-center gap-1.5 shadow-lg transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>+ Log Daily Expense</span>
          </button>
        </div>
      </div>

      {/* Filter toolbar */}
      <div className="flex justify-between items-center flex-wrap gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <select
            value={selectedCat}
            onChange={e => setSelectedCat(e.target.value)}
            className="p-2.5 bg-surface border border-border rounded-2xl text-xs text-text outline-none focus:border-orange-400 font-medium"
          >
            <option value="all">All Expense Categories</option>
            <option value="Sample Transport">Sample Transport / Bus Fare</option>
            <option value="Maintenance / Repairs">Maintenance & Repairs</option>
            <option value="Bank Deposit Cash">Bank Deposit (Cash Out)</option>
            <option value="Staff Daily Wage">Staff Daily Wage</option>
            <option value="Tea & Miscellaneous">Tea & Miscellaneous</option>
            <option value="Electricity & Utility">Electricity & Utility</option>
            <option value="Distributor Cash Paid">Distributor Cash Paid</option>
          </select>

          <div className="flex items-center gap-1.5 bg-surface border border-border px-3 py-1.5 rounded-2xl text-xs text-text-muted">
            <Calendar className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400" />
            <input
              type="date"
              value={selectedDate}
              onChange={e => setSelectedDate(e.target.value)}
              className="bg-transparent text-text font-mono text-xs outline-none cursor-pointer"
              title="Filter by Date"
            />
            {selectedDate && (
              <button
                type="button"
                onClick={() => setSelectedDate('')}
                className="text-text-muted hover:text-text text-xs px-1"
                title="Clear date filter"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-text-muted absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search description, category..."
            className="pl-9 pr-9 py-2 glass-input rounded-2xl text-xs w-64"
          />
          <SearchClearButton value={search} onClear={() => setSearch('')} />
        </div>
      </div>

      <div className="glass-panel rounded-3xl overflow-hidden text-xs text-text">
        <div
          ref={virtualRows.containerRef}
          onScroll={virtualRows.onScroll}
          style={{ maxHeight: virtualRows.maxHeight }}
          className="overflow-auto"
        >
          <table className="w-full text-left border-collapse">
            <thead className="bg-surface-elevated border-b border-border text-[11px] font-semibold text-text-muted uppercase backdrop-blur-md">
              <tr>
                <th className="p-3.5">Expense Date</th>
                <th className="p-3.5">Category</th>
                <th className="p-3.5">Description / Remarks</th>
                <th className="p-3.5 font-bold text-text text-right">Amount ({currencySymbol})</th>
                {setExpenses && <th className="p-3.5 text-center">Action</th>}
              </tr>
            </thead>
            <tbody id="expense-table-rows" className="divide-y divide-border text-text">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={setExpenses ? 5 : 4} className="p-8 text-center text-text-muted">
                    No expense records found.
                  </td>
                </tr>
              ) : (
                <>
                  {virtualRows.topSpacerHeight > 0 && (
                    <tr aria-hidden="true">
                      <td colSpan={setExpenses ? 5 : 4} style={{ height: virtualRows.topSpacerHeight, padding: 0, border: 0 }} />
                    </tr>
                  )}
                  {virtualRows.visibleItems.map(e => (
                  <tr key={e.id} style={{ height: virtualRows.rowHeight }} className="hover:bg-bg transition">
                    <td className="p-3.5 font-mono text-text-muted">{e.date}</td>
                    <td className="p-3.5">
                      <span className="bg-warning/15 text-warning border border-warning/30 font-semibold px-2.5 py-1 rounded-full text-[11px]">
                        {e.cat}
                      </span>
                    </td>
                    <td className="p-3.5 text-text font-medium max-w-[36rem] truncate" title={e.desc}>{e.desc}</td>
                    <td className="p-3.5 font-mono font-bold text-warning text-right text-sm">
                      {currencySymbol} {Number(e.amt).toFixed(2)}
                    </td>
                    {setExpenses && (
                      <td className="p-3.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleDeleteExpense(e.id, Number(e.amt))}
                          className="p-1.5 bg-danger/15 hover:bg-danger/25 text-danger border border-danger/30 rounded-lg transition cursor-pointer"
                          title="Delete Expense Record"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                  ))}
                  {virtualRows.bottomSpacerHeight > 0 && (
                    <tr aria-hidden="true">
                      <td colSpan={setExpenses ? 5 : 4} style={{ height: virtualRows.bottomSpacerHeight, padding: 0, border: 0 }} />
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
