import { PaymentConfirmedClient } from "@/components/payment/PaymentConfirmedClient";
import {
  validPaymentConfirmationKind,
  type PaymentConfirmationKind,
} from "@/lib/gotab/payment-confirmation";

type PageProps = {
  searchParams: Promise<{
    id?: string | string[];
    token?: string | string[];
    payment?: string | string[];
    kind?: string | string[];
  }>;
};

function first(value?: string | string[]): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function PaymentConfirmedPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const rawKind = first(params.kind);
  const kind: PaymentConfirmationKind = validPaymentConfirmationKind(rawKind)
    ? rawKind
    : "karaoke";

  return (
    <PaymentConfirmedClient
      reservationId={first(params.id)}
      token={first(params.token)}
      initialConfirmed={first(params.payment) === "complete"}
      kind={kind}
    />
  );
}
