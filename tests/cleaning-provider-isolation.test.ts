import { afterEach, it, expect, vi } from "vitest";
const calls=vi.hoisted(()=>({rpc:vi.fn().mockResolvedValue({data:true,error:null}),from:vi.fn()}));
vi.mock("@/lib/supabase/env",()=>({isSupabaseConfigured:()=>true}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>calls}));
import { markRoomCleaned, cleaningLogForRange } from "@/lib/room-cleaning";
afterEach(()=>vi.unstubAllGlobals());
it("records cleaning and loads history using only our database, with zero Singa requests",async()=>{
  const fetch=vi.fn().mockRejectedValue(new Error("Unexpected external provider request"));vi.stubGlobal("fetch",fetch);
  const q={select:()=>q,gte:()=>q,lt:()=>q,order:()=>q,range:()=>Promise.resolve({data:[],error:null})};
  calls.from.mockReturnValue(q);
  await markRoomCleaned("alert-1","Signed Employee");
  await expect(cleaningLogForRange("2026-10-12T04:00:00Z","2026-10-13T04:00:00Z")).resolves.toEqual([]);
  expect(calls.rpc).toHaveBeenCalledWith("complete_room_cleaning",{p_alert_id:"alert-1",p_employee_name:"Signed Employee"});
  expect(calls.from).toHaveBeenCalledWith("room_cleaning_log");expect(fetch).not.toHaveBeenCalled();
});
