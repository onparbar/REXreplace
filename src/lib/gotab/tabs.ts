import { gotabGraphQL } from "./client";
import { getGoTabConfig } from "./config";

export type GoTabPayment = {
  name?: string;
  last4?: string;
  tipAmount?: number;
  subtotal?: number;
  totalAmount?: number;
  paymentType?: string;
  paymentSource?: string;
};

export type GoTabTabNode = {
  name?: string;
  tabId?: string;
  tabUuid?: string;
  status?: string;
  subtotal?: number;
  total?: number;
  opened?: string;
  closed?: string;
  itemsList?: Array<{
    name?: string;
    subtotal?: number;
    quantity?: number;
    notes?: unknown;
  }>;
  paymentsList?: GoTabPayment[];
};

const TABS_QUERY = `query LocationTabs(
  $locationUuid: String!
  $limit: Int
  $cursor: Cursor
  $tabsCondition: TabCondition
  $itemFilter: ItemFilter
  $paymentsListCondition: PaymentCondition
) {
  location(locationUuid: $locationUuid) {
    tabs(first: $limit, after: $cursor, condition: $tabsCondition) {
      nodes {
        name
        tabId
        tabUuid
        status
        subtotal
        total
        opened
        closed
        itemsList(filter: $itemFilter) {
          name
          subtotal
          quantity
          notes
        }
        paymentsList(condition: $paymentsListCondition) {
          name
          last4
          tipAmount
          subtotal
          totalAmount
          paymentType
          paymentSource
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}`;

function fiscalDayFromIsoDate(dateIso: string): number {
  const [y, m, d] = dateIso.split("-").map(Number);
  return y * 10000 + m * 100 + d;
}

export async function fetchTabsForFiscalDay(
  dateIso: string,
): Promise<GoTabTabNode[]> {
  const cfg = getGoTabConfig();
  const fiscalDay = fiscalDayFromIsoDate(dateIso);
  const all: GoTabTabNode[] = [];
  let cursor: string | null = null;

  type TabsPage = {
    location: {
      tabs: {
        nodes: GoTabTabNode[];
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      } | null;
    } | null;
  };

  for (let page = 0; page < 50; page++) {
    const data: TabsPage = await gotabGraphQL<TabsPage>(TABS_QUERY, {
      locationUuid: cfg.locationUuid,
      limit: 100,
      cursor,
      tabsCondition: { fiscalDay, hasPlacedOrders: true },
      itemFilter: { ordered: { equalTo: true } },
      paymentsListCondition: { status: "SUCCESS" },
    });

    const conn = data.location?.tabs;
    if (!conn) break;
    all.push(...(conn.nodes ?? []));
    if (!conn.pageInfo.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
  }

  return all;
}

export function tabHasSuccessfulPayment(tab: GoTabTabNode): boolean {
  const payments = tab.paymentsList ?? [];
  return payments.some(
    (p) => (p.totalAmount ?? p.subtotal ?? 0) > 0 || Boolean(p.last4),
  );
}

export function tabTotalCents(tab: GoTabTabNode): number {
  const total = tab.total ?? tab.subtotal ?? 0;
  return Math.round(Number(total));
}
