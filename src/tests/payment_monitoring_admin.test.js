import test, { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Simulated Payment Ledger & Reconciliation Store
class SimulatedPaymentLedger {
  constructor() {
    this.reset();
  }

  reset() {
    this.ridePayments = [
      {
        id: 'pm-001',
        trip_id: 'trip-101',
        booking_id: 'bk-3d6548db',
        passenger_id: 'usr-pass-1',
        driver_id: 'usr-driv-1',
        total_amount: 715,
        commission_amount: 107.25,
        driver_amount: 607.75,
        payment_status: 'paid',
        cashfree_order_id: 'order_test_715',
        cashfree_payment_id: 'pay_test_888',
        paid_at: '2026-11-11T10:00:00Z',
        created_at: '2026-11-11T09:55:00Z',
        customer_name: 'Arulprakash',
        customer_phone: '+919876543210'
      },
      {
        id: 'pm-002',
        trip_id: 'trip-102',
        booking_id: 'bk-4e8912fa',
        passenger_id: 'usr-pass-2',
        driver_id: 'usr-driv-2',
        total_amount: 250,
        commission_amount: 37.5,
        driver_amount: 212.5,
        payment_status: 'pending',
        cashfree_order_id: 'order_test_250',
        cashfree_payment_id: null,
        paid_at: null,
        created_at: '2026-11-11T10:30:00Z',
        customer_name: 'Rahul Sharma',
        customer_phone: '+919811122233'
      }
    ];

    this.walletRecharges = [
      {
        id: 'rechg-001',
        driver_id: 'usr-driv-1',
        amount: 500,
        status: 'paid',
        cashfree_order_id: 'order_wallet_500',
        cashfree_payment_id: 'pay_wallet_999',
        created_at: '2026-11-11T09:00:00Z',
        updated_at: '2026-11-11T09:05:00Z',
        driver_name: 'Captain Ramesh',
        driver_phone: '+919123456780'
      }
    ];

    this.driverWallets = {
      'usr-driv-1': 1107.75, // 607.75 (ride) + 500 (topup)
      'usr-driv-2': 0
    };
  }

  // Calculate platform financial metrics
  calculateFinancialMetrics() {
    const paidRides = this.ridePayments.filter(p => p.payment_status === 'paid');
    const paidRecharges = this.walletRecharges.filter(w => w.status === 'paid');

    const totalRideVolume = paidRides.reduce((sum, p) => sum + p.total_amount, 0);
    const totalWalletVolume = paidRecharges.reduce((sum, w) => sum + w.amount, 0);
    const totalVolume = totalRideVolume + totalWalletVolume;

    const totalCommission = paidRides.reduce((sum, p) => sum + p.commission_amount, 0);
    const paidCount = paidRides.length + paidRecharges.length;
    const pendingCount = this.ridePayments.filter(p => p.payment_status === 'pending').length;
    const failedCount = this.ridePayments.filter(p => p.payment_status === 'failed').length;

    return { totalVolume, totalCommission, paidCount, pendingCount, failedCount };
  }

  // Filter and search logic
  filterTransactions({ type = 'all', status = 'all', query = '' }) {
    const normalizedRides = this.ridePayments.map(r => ({
      id: r.id,
      type: 'ride',
      booking_id: r.booking_id,
      order_id: r.cashfree_order_id,
      payment_id: r.cashfree_payment_id,
      amount: r.total_amount,
      commission: r.commission_amount,
      status: r.payment_status,
      customer_name: r.customer_name,
      customer_phone: r.customer_phone,
      timestamp: r.paid_at || r.created_at
    }));

    const normalizedRecharges = this.walletRecharges.map(w => ({
      id: w.id,
      type: 'wallet',
      booking_id: null,
      order_id: w.cashfree_order_id,
      payment_id: w.cashfree_payment_id,
      amount: w.amount,
      commission: 0,
      status: w.status,
      customer_name: w.driver_name,
      customer_phone: w.driver_phone,
      timestamp: w.updated_at || w.created_at
    }));

    let all = [...normalizedRides, ...normalizedRecharges];

    if (type !== 'all') {
      all = all.filter(t => t.type === type);
    }

    if (status !== 'all') {
      all = all.filter(t => t.status === status);
    }

    if (query.trim()) {
      const q = query.toLowerCase().trim();
      all = all.filter(t => 
        (t.order_id && t.order_id.toLowerCase().includes(q)) ||
        (t.payment_id && t.payment_id.toLowerCase().includes(q)) ||
        (t.booking_id && t.booking_id.toLowerCase().includes(q)) ||
        (t.customer_name && t.customer_name.toLowerCase().includes(q))
      );
    }

    return all;
  }

  // Verify HMAC-SHA256 signature
  verifySignature(orderId, paymentId, receivedSignature, secret = 'mock_secret_key') {
    // Simulated HMAC calculation
    const expected = `hmac_${orderId}_${paymentId}_${secret}`;
    return expected === receivedSignature;
  }
}

describe('Admin Panel — Payment Gateway & Transaction Monitoring Suite', () => {
  let ledger;

  beforeEach(() => {
    ledger = new SimulatedPaymentLedger();
  });

  describe('1. Gateway Metrics & Financial Reconciliation', () => {
    it('accurately reconciles total transaction volume across rides and wallet top-ups', () => {
      const metrics = ledger.calculateFinancialMetrics();
      // Ride: 715 + Wallet: 500 = 1215
      assert.strictEqual(metrics.totalVolume, 1215);
      assert.strictEqual(metrics.paidCount, 2);
    });

    it('correctly calculates 15% platform commission on settled ride payments', () => {
      const metrics = ledger.calculateFinancialMetrics();
      // 15% of 715 = 107.25
      assert.strictEqual(metrics.totalCommission, 107.25);
    });

    it('accurately identifies pending payments awaiting customer completion', () => {
      const metrics = ledger.calculateFinancialMetrics();
      assert.strictEqual(metrics.pendingCount, 1);
      assert.strictEqual(metrics.failedCount, 0);
    });
  });

  describe('2. Transaction Filtering & Search Capabilities', () => {
    it('filters transactions by type (ride payments vs wallet recharges)', () => {
      const rides = ledger.filterTransactions({ type: 'ride' });
      assert.strictEqual(rides.length, 2);
      assert.ok(rides.every(r => r.type === 'ride'));

      const wallets = ledger.filterTransactions({ type: 'wallet' });
      assert.strictEqual(wallets.length, 1);
      assert.ok(wallets.every(w => w.type === 'wallet'));
    });

    it('filters transactions by payment status (paid, pending, failed)', () => {
      const paid = ledger.filterTransactions({ status: 'paid' });
      assert.strictEqual(paid.length, 2); // 1 ride + 1 wallet

      const pending = ledger.filterTransactions({ status: 'pending' });
      assert.strictEqual(pending.length, 1);
      assert.strictEqual(pending[0].order_id, 'order_test_250');
    });

    it('searches transactions by Razorpay Order ID', () => {
      const results = ledger.filterTransactions({ query: 'order_test_715' });
      assert.strictEqual(results.length, 1);
      assert.strictEqual(results[0].booking_id, 'bk-3d6548db');
      assert.strictEqual(results[0].amount, 715);
    });

    it('searches transactions by Passenger/Customer name', () => {
      const results = ledger.filterTransactions({ query: 'Arulprakash' });
      assert.strictEqual(results.length, 1);
      assert.strictEqual(results[0].customer_name, 'Arulprakash');
    });

    it('searches transactions by Booking ID snippet', () => {
      const results = ledger.filterTransactions({ query: '3d6548db' });
      assert.strictEqual(results.length, 1);
      assert.strictEqual(results[0].order_id, 'order_test_715');
    });
  });

  describe('3. Cryptographic Signature & Anti-Tampering Verification', () => {
    it('validates authentic payment signature matching order and payment ID', () => {
      const validSig = 'hmac_order_test_715_pay_test_888_mock_secret_key';
      const isValid = ledger.verifySignature('order_test_715', 'pay_test_888', validSig, 'mock_secret_key');
      assert.strictEqual(isValid, true);
    });

    it('strictly rejects forged or tampered payment signature', () => {
      const forgedSig = 'hmac_order_test_715_pay_test_888_tampered_key';
      const isValid = ledger.verifySignature('order_test_715', 'pay_test_888', forgedSig, 'mock_secret_key');
      assert.strictEqual(isValid, false);
    });
  });
});

