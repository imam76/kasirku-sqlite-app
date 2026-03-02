import { useEffect, useMemo, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { dbApi } from '@/lib/sqlite';
import { useTransactionStore } from '@/store/transactionStore';

export const useTransaction = () => {
  const queryClient = useQueryClient();
  const {
    products,
    cart,
    searchTerm,
    paymentAmount,
    showPayment,
    modal,
    setProducts,
    setSearchTerm,
    setPaymentAmount,
    setShowPayment,
    showModal,
    addToCart,
    updateQuantity,
    removeFromCart,
    closeModal,
    reset,
  } = useTransactionStore();

  const loadProducts = useCallback(async () => {
    const data = await dbApi.getProductsByName();
    setProducts(data);
  }, [setProducts]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const filteredProducts = useMemo(() => {
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.sku.toLowerCase().includes(searchTerm.toLowerCase())
    );
  }, [products, searchTerm]);

  const calculateTotal = useCallback(() => {
    return cart.reduce((sum, item) => sum + item.product.selling_price * item.quantity, 0);
  }, [cart]);

  const handleCheckout = async () => {
    const total = calculateTotal();
    const payment = parseFloat(paymentAmount);

    if (isNaN(payment) || payment < total) {
      showModal('error', 'Pembayaran Tidak Valid', 'Jumlah pembayaran tidak valid atau kurang!');
      return;
    }

    const { transaction } = await dbApi.createTransaction({
      items: cart,
      paymentAmount: payment
    });

    showModal('success', 'Transaksi Berhasil', 'Transaksi telah berhasil disimpan.', {
      transactionNumber: transaction.transaction_number,
      total: transaction.total_amount,
      payment: transaction.payment_amount,
      change: transaction.change_amount,
    });

    queryClient.invalidateQueries({ queryKey: ['transactions-history'] });
    reset();
    loadProducts();
  };

  return {
    products,
    cart,
    searchTerm,
    paymentAmount,
    showPayment,
    filteredProducts,
    addToCart,
    updateQuantity,
    removeFromCart,
    calculateTotal,
    handleCheckout,
    clearCart: reset,
    setSearchTerm,
    setPaymentAmount,
    setShowPayment,
    modal,
    closeModal,
  };
};
