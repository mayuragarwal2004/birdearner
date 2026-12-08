import { collectAndVerifyPayment } from "./paymentCheckout";

// Collects `amount` (in rupees) through the active payment gateway and credits
// it to the client's wallet. Uses create-order + SDK checkout + verify-payment.
// Resolves to { success: true } or { success: false, cancelled, message }.
export const payAmountToWallet = async ({
  amount,
  name,
  email,
  phone,
  pictureUrl,
  description,
}) =>
  collectAndVerifyPayment({
    amount,
    type: "WALLET_DEPOSIT",
    description,
    name,
    email,
    phone,
    pictureUrl,
  });
