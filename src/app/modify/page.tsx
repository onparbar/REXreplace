import { ModifyReservationClient } from "@/components/modify/ModifyReservationClient";

type ModifyPageProps = {
  searchParams: Promise<{
    id?: string | string[];
    token?: string | string[];
    payment?: string | string[];
  }>;
};

function firstParam(value?: string | string[]): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function ModifyReservationPage({
  searchParams,
}: ModifyPageProps) {
  const params = await searchParams;
  return (
    <ModifyReservationClient
      reservationId={firstParam(params.id)}
      token={firstParam(params.token)}
      paymentStatus={firstParam(params.payment)}
    />
  );
}
