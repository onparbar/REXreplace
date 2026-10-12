import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks=vi.hoisted(()=>({mark:vi.fn(),history:vi.fn()}));
vi.mock("@/lib/room-cleaning",()=>({markRoomCleaned:mocks.mark,cleaningLogForRange:mocks.history,listRoomCleaningAlerts:vi.fn(),markGuestReadyForCleaning:vi.fn()}));
import { DELETE } from "@/app/api/room-cleaning-alerts/route";
import { GET } from "@/app/api/cleaning-history/route";
import { staffSessionToken, STAFF_AUTH_COOKIE } from "@/lib/staff-auth";
beforeEach(()=>{
  vi.clearAllMocks();vi.stubEnv("STAFF_AUTH_SECRET","test-secret");vi.stubEnv("STAFF_EMPLOYEE_PIN_ROSTER_JSON",JSON.stringify([{name:"Signed Employee",pin:"1234"}]));
  mocks.mark.mockResolvedValue(undefined);mocks.history.mockResolvedValue([]);
});
afterEach(()=>vi.unstubAllEnvs());
async function request(path:string,options:{method?:string;body?:string}={}){
  return new NextRequest(`https://example.com${path}`,{...options,headers:{cookie:`${STAFF_AUTH_COOKIE}=${await staffSessionToken({name:"Signed Employee"})}`}});
}
it("records the signed employee instead of trusting a caller-supplied name",async()=>{
  const response=await DELETE(await request('/api/room-cleaning-alerts?id=alert-1',{method:"DELETE",body:JSON.stringify({employeeName:"Forged Employee"})}));
  expect(response.status).toBe(200);expect(mocks.mark).toHaveBeenCalledWith("alert-1","Signed Employee");
});
it("protects both the log and cleaning confirmation from unsigned callers",async()=>{
  expect((await GET(new NextRequest('https://example.com/api/cleaning-history?from=2026-10-12&to=2026-10-12'))).status).toBe(401);
  expect((await DELETE(new NextRequest('https://example.com/api/room-cleaning-alerts?id=alert-1',{method:"DELETE"}))).status).toBe(401);
  expect(mocks.mark).not.toHaveBeenCalled();expect(mocks.history).not.toHaveBeenCalled();
});
it("uses venue midnight boundaries and rejects invalid or reversed date ranges",async()=>{
  expect((await GET(await request('/api/cleaning-history?from=2026-10-12&to=2026-10-12'))).status).toBe(200);
  expect(mocks.history).toHaveBeenCalledWith('2026-10-12T04:00:00.000Z','2026-10-13T04:00:00.000Z');
  for(const range of ['from=2026-02-30&to=2026-03-01','from=2026-10-12&to=2026-10-11','from=2020-01-01&to=2026-10-12'])expect((await GET(await request('/api/cleaning-history?'+range))).status).toBe(400);
});
