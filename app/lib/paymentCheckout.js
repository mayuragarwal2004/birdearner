import RazorpayCheckout from "react-native-razorpay";
import {
  CFPaymentGatewayService,
} from "react-native-cashfree-pg-sdk";
import {
  CFDropCheckoutPayment,
  CFEnvironment,
  CFPaymentComponentBuilder,
  CFPaymentModes,
  CFSession,
  CFThemeBuilder,
} from "cashfree-pg-api-contract";
import apiService from "./apiService";

const isRazorpayCancelled = (error) =>
  error?.code === 0 ||
  error?.description === "Payment Cancelled" ||
  error?.error?.description === "Payment Cancelled";

/**
 * Opens Cashfree Drop checkout and resolves with orderId on success.
 */
const openCashfreeCheckout = ({ paymentSessionId, orderId, environment }) =>
  new Promise((resolve, reject) => {
    const env =
      String(environment || "").toUpperCase() === "PRODUCTION"
        ? CFEnvironment.PRODUCTION
        : CFEnvironment.SANDBOX;

    CFPaymentGatewayService.setCallback({
      onVerify(verifiedOrderId) {
        CFPaymentGatewayService.removeCallback();
        resolve(verifiedOrderId || orderId);
      },
      onError(error, failedOrderId) {
        CFPaymentGatewayService.removeCallback();
        const message =
          error?.message ||
          error?.getMessage?.() ||
          (typeof error === "string" ? error : "Cashfree payment failed");
        const err = new Error(message);
        err.cancelled = /cancel/i.test(String(message));
        err.orderId = failedOrderId || orderId;
        reject(err);
      },
    });

    try {
      const session = new CFSession(paymentSessionId, orderId, env);
      const components = new CFPaymentComponentBuilder()
        .add(CFPaymentModes.CARD)
        .add(CFPaymentModes.UPI)
        .add(CFPaymentModes.NB)
        .add(CFPaymentModes.WALLET)
        .add(CFPaymentModes.EMI)
        .add(CFPaymentModes.PAY_LATER)
        .build();
      const theme = new CFThemeBuilder()
        .setNavigationBarBackgroundColor("#4B0082")
        .setNavigationBarTextColor("#FFFFFF")
        .setButtonBackgroundColor("#4B0082")
        .setButtonTextColor("#FFFFFF")
        .setPrimaryTextColor("#212121")
        .setSecondaryTextColor("#757575")
        .build();
      const dropPayment = new CFDropCheckoutPayment(session, components, theme);
      CFPaymentGatewayService.doPayment(dropPayment);
    } catch (error) {
      CFPaymentGatewayService.removeCallback();
      reject(error);
    }
  });

/**
 * Collect payment through the API-selected gateway (Razorpay or Cashfree),
 * then verify on the backend so wallet / settlement credits apply.
 *
 * @returns {{ success: true } | { success: false, cancelled: boolean, message: string }}
 */
export const collectAndVerifyPayment = async ({
  amount,
  type = "WALLET_DEPOSIT",
  description,
  name,
  email,
  phone,
  pictureUrl,
}) => {
  const payable = Math.round(Number(amount) * 100) / 100;
  if (!payable || payable <= 0) {
    return { success: false, cancelled: false, message: "Invalid amount" };
  }

  try {
    await apiService.init();

    const orderResponse = await apiService.createPaymentOrder({
      amount: payable,
      description: description || (type === "SETTLEMENT" ? "Outstanding Balance Settlement" : "Wallet Deposit"),
      type,
      customerName: name,
      customerEmail: email,
      customerPhone: phone,
    });

    if (!orderResponse?.success) {
      return {
        success: false,
        cancelled: false,
        message: orderResponse?.message || "Could not start payment",
      };
    }

    const gateway = orderResponse.gateway || "razorpay";
    const { order } = orderResponse;

    if (gateway === "cashfree") {
      if (!order?.paymentSessionId || !order?.id) {
        return {
          success: false,
          cancelled: false,
          message: "Cashfree session missing from server response",
        };
      }

      const verifiedOrderId = await openCashfreeCheckout({
        paymentSessionId: order.paymentSessionId,
        orderId: order.id,
        environment: order.environment,
      });

      const verification = await apiService.verifyPayment({
        gateway: "cashfree",
        orderId: verifiedOrderId || order.id,
      });

      if (!verification?.success) {
        return {
          success: false,
          cancelled: false,
          message: verification?.message || "Payment verification failed",
        };
      }
      return { success: true };
    }

    // Razorpay (default)
    const razorpayResponse = await RazorpayCheckout.open({
      description: description || `Pay ₹${payable.toFixed(2)}`,
      image: pictureUrl,
      currency: order.currency,
      key: order.key,
      amount: order.amount,
      order_id: order.id,
      name: name || "Bird Earner",
      prefill: {
        email: email || "",
        phone: phone || "",
        name: name || "",
      },
      theme: { color: "#4B0082" },
    });

    const verification = await apiService.verifyPayment({
      gateway: "razorpay",
      razorpay_order_id: razorpayResponse.razorpay_order_id,
      razorpay_payment_id: razorpayResponse.razorpay_payment_id,
      razorpay_signature: razorpayResponse.razorpay_signature,
    });

    if (!verification?.success) {
      return {
        success: false,
        cancelled: false,
        message: verification?.message || "Payment verification failed",
      };
    }
    return { success: true };
  } catch (error) {
    const cancelled = Boolean(error?.cancelled) || isRazorpayCancelled(error);
    return {
      success: false,
      cancelled,
      message: cancelled
        ? "Payment was cancelled"
        : error?.message || "Payment failed",
    };
  }
};

/** @deprecated Prefer collectAndVerifyPayment — kept for call-site clarity */
export const payAmountToWallet = async (opts) =>
  collectAndVerifyPayment({ ...opts, type: "WALLET_DEPOSIT" });
