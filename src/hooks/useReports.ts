import { useQuery } from '@tanstack/react-query';
import { dbApi } from '@/lib/sqlite';
import dayjs from '@/lib/dayjs';
import { Transaction, StockPurchase } from '@/types';

interface SalesReportData {
  transactions: Transaction[];
  totalRevenue: number;
  totalProfit: number;
  totalItems: number;
  averageTransaction: number;
}

interface PurchaseReportData {
  purchases: StockPurchase[];
  totalCost: number;
  totalQuantity: number;
  uniqueProducts: number;
  averageCostPerUnit: number;
}

export const useSalesReport = (startDate?: string, endDate?: string) => {
  return useQuery({
    queryKey: ['salesReport', startDate, endDate],
    queryFn: async (): Promise<SalesReportData> => {
      const startISO = startDate ? dayjs.tz(startDate).startOf('day').toISOString() : undefined;
      const endISO = endDate ? dayjs.tz(endDate).endOf('day').toISOString() : undefined;
      const { transactions, totalRevenue, totalProfit, totalItems, averageTransaction } = await dbApi.getSalesReport(startISO, endISO);
      return { transactions: transactions as Transaction[], totalRevenue, totalProfit, totalItems, averageTransaction };
    },
  });
};

export const usePurchaseReport = (startDate?: string, endDate?: string) => {
  return useQuery({
    queryKey: ['purchaseReport', startDate, endDate],
    queryFn: async (): Promise<PurchaseReportData> => {
      const startISO = startDate ? dayjs.tz(startDate).startOf('day').toISOString() : undefined;
      const endISO = endDate ? dayjs.tz(endDate).endOf('day').toISOString() : undefined;
      const { purchases, totalCost, totalQuantity, uniqueProducts, averageCostPerUnit } = await dbApi.getPurchaseReport(startISO, endISO);
      return { purchases: purchases as StockPurchase[], totalCost, totalQuantity, uniqueProducts, averageCostPerUnit };
    },
  });
};

