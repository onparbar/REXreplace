import { beforeEach, afterEach, it, expect, vi } from "vitest";
const state=vi.hoisted(()=>({rpc:vi.fn(),from:vi.fn(),sms:vi.fn(),updates:[] as unknown[],after:vi.fn()}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({rpc:state.rpc,from:state.from})}));
vi.mock("@/lib/supabase/env",()=>({isSupabaseConfigured:()=>true}));
vi.mock("@/lib/sms/twilio",()=>({sendSms:state.sms}));
vi.mock("next/server",()=>({after:state.after}));
import { sendSingaIncidentAlert, singaFailureNeedsAlert } from "@/lib/singa/incident-alert";
beforeEach(()=>{
  vi.clearAllMocks();state.updates.length=0;
  state.rpc.mockResolvedValue({data:"claim-1",error:null});state.sms.mockResolvedValue(true);
  state.from.mockImplementation(()=>{
    const q={update:(value:unknown)=>{state.updates.push(value);return q;},eq:()=>q,then:(resolve:(value:unknown)=>void)=>resolve({error:null})};return q;
  });
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it("texts the requested number with a sanitized message; a suppressed claim sends nothing",async()=>{
  await sendSingaIncidentAlert({area:"room timers",issue:"HTTP 403"});
  expect(state.sms).toHaveBeenCalledWith("+13309906737",expect.stringContaining("Possible access or API route change"));
  expect(state.updates).toEqual([{sms_sent:true}]);
  state.rpc.mockResolvedValue({data:null,error:null});await sendSingaIncidentAlert({area:"room timers",issue:"HTTP 404"});
  expect(state.sms).toHaveBeenCalledTimes(1);
});
it("backs off five minutes if Twilio cannot accept the message",async()=>{
  state.sms.mockResolvedValue(false);await sendSingaIncidentAlert({area:"login",issue:"HTTP 403"});
  expect(state.updates[0]).toMatchObject({sms_sent:false,next_alert_at:expect.any(String)});
});
it("detects route/access failures but ignores normal missing individual sessions and validation errors",()=>{
  for(const status of [401,403,405,410,500])expect(singaFailureNeedsAlert(status,"/timer/devices")).toBe(true);
  expect(singaFailureNeedsAlert(404,"/timer/devices?organization_id=secret")).toBe(true);
  expect(singaFailureNeedsAlert(404,"/timer/sessions/session-123?organization_id=secret")).toBe(false);
  expect(singaFailureNeedsAlert(400,"/timer/sessions")).toBe(false);
});
it("observes an existing failed Singa call without retrying or making an extra Singa request",async()=>{
  vi.stubEnv("SINGA_API_KEY","synthetic-key");vi.stubEnv("SINGA_ORGANIZATION_ID","synthetic-org");
  const fetchMock=vi.fn().mockResolvedValue(new Response("Route blocked",{status:403}));vi.stubGlobal("fetch",fetchMock);
  const {listSingaTimerDevices}=await import("@/lib/singa/client");
  await expect(listSingaTimerDevices()).rejects.toThrow("Singa request failed (403");
  expect(fetchMock).toHaveBeenCalledTimes(1);expect(state.after).toHaveBeenCalledTimes(1);
  expect(state.sms).not.toHaveBeenCalled();
  await state.after.mock.calls[0][0]();
  expect(state.sms).toHaveBeenCalledTimes(1);
});
