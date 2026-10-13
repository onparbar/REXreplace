import { describe, expect, it } from 'vitest';
import { captureScheduleEvidence } from '../src/lib/entertainment-schedule/evidence';

describe('Event Host source evidence handoff', () => {
  const payload = { from: '2026-10-13', to: '2026-10-13', timeZone: 'America/New_York', reservationCount: 1,
    reservations: [{id:'spanning',operatingDate:'2026-10-10',eventId:'event-1',resourceId:'pool-1',startAt:'2026-10-10T20:00Z',endAt:'2026-10-15T01:00Z',needsReview:false}],
    evidence:{version:2,sourceReadCompletedAt:'2026-10-13T12:00:00Z',receiptId:'original-receipt',events:[{eventId:'buyout',fullBuyout:true,allocationIds:[]}]}};
  it('preserves original clocks, spanning IDs and allocation-free buyouts even for resources REX does not sell', () => {
    const result=captureScheduleEvidence(payload);
    expect(result?.evidence).toEqual(payload.evidence);
    expect(result?.reservations[0]).toMatchObject({id:'spanning',operatingDate:'2026-10-10',resourceId:'pool-1'});
  });
  it('does not manufacture coverage for legacy or truncated responses', () => {
    expect(captureScheduleEvidence({...payload,evidence:undefined})).toBeNull();
    expect(captureScheduleEvidence({...payload,reservationCount:2})).toBeNull();
    expect(captureScheduleEvidence({...payload,reservationCount:2,reservations:[...payload.reservations,...payload.reservations]})).toBeNull();
  });
});
