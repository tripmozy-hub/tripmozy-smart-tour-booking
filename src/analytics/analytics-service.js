// ============================================================================
// TripMozy First-Party Visitor Analytics & Traffic Monitoring Service
// Privacy-preserving, deduplicated Website + PWA analytics, real-time active
// sessions (5-min window), traffic sources, coarse geo, booking funnel & CSV.
// ============================================================================

const crypto = require('node:crypto');
const { AccessControlError } = require('../auth/roles');

const SENSITIVE_PARAM_RE = /^(token|otp|password|pass|secret|key|auth|authorization|code|sig|signature|access_token|refresh_token)$/i;

const FUNNEL_STEPS = [
  { key: 'booking_page_viewed', label: 'Booking Page Viewed' },
  { key: 'search_initiated', label: 'Search Initiated' },
  { key: 'search_results_displayed', label: 'Search Results Displayed' },
  { key: 'booking_form_started', label: 'Booking Form Started' },
  { key: 'booking_submitted', label: 'Booking Submitted' },
  { key: 'payment_initiated', label: 'Payment Initiated' },
  { key: 'payment_successful', label: 'Payment Successful' },
  { key: 'booking_confirmed', label: 'Booking Confirmed' }
];

function toSqlIso(dt) {
  return dt.toISOString().slice(0, 19).replace('T', ' ');
}

function sanitizePath(rawPath = '/') {
  const s = String(rawPath || '/').trim() || '/';
  try {
    const u = new URL(s, 'https://tripmozy.local');
    const kept = new URLSearchParams();
    for (const [k, v] of u.searchParams.entries()) {
      if (!SENSITIVE_PARAM_RE.test(k)) kept.set(k, v);
    }
    const qs = kept.toString();
    return (u.pathname || '/') + (qs ? '?' + qs : '');
  } catch (_) {
    return s.split('?')[0].slice(0, 240) || '/';
  }
}

function extractHost(rawRef = '') {
  const s = String(rawRef || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    const host = (u.hostname || '').toLowerCase().replace(/^www\./, '');
    if (host.includes('tripmozy') || host === 'localhost' || host === '127.0.0.1') return '';
    return host.slice(0, 120);
  } catch (_) {
    return '';
  }
}

function classifySource({ source = '', medium = '', campaign = '', referrerHost = '' }) {
  const src = String(source || '').toLowerCase().trim();
  const med = String(medium || '').toLowerCase().trim();
  const ref = String(referrerHost || '').toLowerCase().trim();

  if (med === 'cpc' || med === 'ppc' || med === 'paid' || med === 'paid_social' || med === 'ads') {
    return 'Paid Campaigns';
  }
  if (src === 'facebook' || src === 'fb' || ref.includes('facebook.com') || ref === 'fb.com' || ref === 'l.facebook.com') {
    return 'Facebook';
  }
  if (src === 'instagram' || src === 'ig' || ref.includes('instagram.com') || ref === 'l.instagram.com') {
    return 'Instagram';
  }
  if (src === 'google' || ref.includes('google.')) {
    return 'Google Search';
  }
  if (src || campaign) {
    return 'Other Campaign Sources';
  }
  if (ref) {
    return 'Referral Websites';
  }
  return 'Direct Traffic';
}

function detectDeviceAndBrowser(ua = '', hintDevice = '') {
  const low = String(ua || '').toLowerCase();
  let deviceCategory = String(hintDevice || '').toLowerCase().trim();
  if (!['mobile', 'tablet', 'desktop'].includes(deviceCategory)) {
    if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(low)) deviceCategory = 'tablet';
    else if (/mobi|iphone|ipod|android|blackberry|opera mini|iemobile/i.test(low)) deviceCategory = 'mobile';
    else deviceCategory = 'desktop';
  }

  let browserCategory = 'other';
  if (/edg\//i.test(low)) browserCategory = 'Edge';
  else if (/opr\/|opera/i.test(low)) browserCategory = 'Opera';
  else if (/chrome|crios/i.test(low) && !/edg\//i.test(low)) browserCategory = 'Chrome';
  else if (/safari/i.test(low) && !/chrome|crios/i.test(low)) browserCategory = 'Safari';
  else if (/firefox|fxios/i.test(low)) browserCategory = 'Firefox';

  return { deviceCategory, browserCategory };
}

function calcDelta(current, previous) {
  const cur = Number(current || 0);
  const prev = Number(previous || 0);
  if (prev === 0) {
    return {
      value: cur,
      previous: 0,
      pctChange: cur > 0 ? 100 : 0,
      trend: cur > 0 ? 'up' : 'flat'
    };
  }
  const pct = Math.round(((cur - prev) / prev) * 1000) / 10;
  return {
    value: cur,
    previous: prev,
    pctChange: pct,
    trend: pct > 0 ? 'up' : (pct < 0 ? 'down' : 'flat')
  };
}

class AnalyticsService {
  constructor(db) {
    this.db = db;
  }

  resolveDateRange({ range = '7d', startDate = '', endDate = '' } = {}) {
    const now = new Date();
    const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0));
    let start = new Date(todayStart);
    let end = new Date(now);
    let prevStart;
    let prevEnd;

    if (range === 'today') {
      start = todayStart;
      prevStart = new Date(todayStart.getTime() - 86400000);
      prevEnd = new Date(todayStart.getTime() - 1000);
    } else if (range === 'yesterday') {
      start = new Date(todayStart.getTime() - 86400000);
      end = new Date(todayStart.getTime() - 1000);
      prevStart = new Date(todayStart.getTime() - 2 * 86400000);
      prevEnd = new Date(todayStart.getTime() - 86400000 - 1000);
    } else if (range === '30d') {
      start = new Date(todayStart.getTime() - 29 * 86400000);
      prevStart = new Date(start.getTime() - 30 * 86400000);
      prevEnd = new Date(start.getTime() - 1000);
    } else if (range === '90d') {
      start = new Date(todayStart.getTime() - 89 * 86400000);
      prevStart = new Date(start.getTime() - 90 * 86400000);
      prevEnd = new Date(start.getTime() - 1000);
    } else if (range === 'this_month') {
      start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
      prevStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0));
      prevEnd = new Date(start.getTime() - 1000);
    } else if (range === 'prev_month') {
      start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0));
      end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0) - 1000);
      prevStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1, 0, 0, 0));
      prevEnd = new Date(start.getTime() - 1000);
    } else if (range === 'custom' && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      start = new Date(`${startDate}T00:00:00Z`);
      end = new Date(`${endDate}T23:59:59Z`);
      const span = Math.max(86400000, end.getTime() - start.getTime() + 1000);
      prevEnd = new Date(start.getTime() - 1000);
      prevStart = new Date(prevEnd.getTime() - span + 1000);
    } else {
      // Default 7d
      start = new Date(todayStart.getTime() - 6 * 86400000);
      prevStart = new Date(start.getTime() - 7 * 86400000);
      prevEnd = new Date(start.getTime() - 1000);
    }

    return {
      range,
      startSql: toSqlIso(start),
      endSql: toSqlIso(end),
      prevStartSql: toSqlIso(prevStart),
      prevEndSql: toSqlIso(prevEnd),
      todayStartSql: toSqlIso(todayStart),
      yesterdayStartSql: toSqlIso(new Date(todayStart.getTime() - 86400000)),
      yesterdayEndSql: toSqlIso(new Date(todayStart.getTime() - 1000)),
      monthStartSql: toSqlIso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0))),
      prevMonthStartSql: toSqlIso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0))),
      prevMonthEndSql: toSqlIso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0) - 1000)),
      nowSql: toSqlIso(now)
    };
  }

  ingestBatch(events = [], reqMeta = {}) {
    if (!Array.isArray(events) || events.length === 0) return { accepted: 0, skipped: 0 };
    if (reqMeta.dnt === true) return { accepted: 0, skipped: events.length, reason: 'dnt_respected' };

    const { deviceCategory, browserCategory } = detectDeviceAndBrowser(reqMeta.userAgent, events[0]?.deviceCategory);
    const country = String(reqMeta.country || 'India').slice(0, 60) || 'Unknown';
    const region = String(reqMeta.region || '').slice(0, 60);
    const city = String(reqMeta.city || '').slice(0, 60);

    let accepted = 0;
    let skipped = 0;

    this.db.transaction((tx) => {
      for (const raw of events.slice(0, 25)) {
        if (!raw || typeof raw !== 'object') { skipped++; continue; }
        if (raw.consentStatus === 'denied') { skipped++; continue; }

        const eventName = String(raw.eventName || 'page_view').trim().slice(0, 64);
        const pagePath = sanitizePath(raw.pagePath || '/');
        // Exclude internal admin traffic
        if (/^\/(admin|tripmozy-admin)/i.test(pagePath)) { skipped++; continue; }

        const visitorId = String(raw.visitorId || '').trim().slice(0, 80);
        const sessionId = String(raw.sessionId || '').trim().slice(0, 80);
        if (visitorId.length < 6 || sessionId.length < 6) { skipped++; continue; }

        const appSource = raw.applicationSource === 'pwa' ? 'pwa' : 'website';
        const refHost = extractHost(raw.referrer || '');
        const utmSource = String(raw.utmSource || '').trim().slice(0, 80);
        const utmMedium = String(raw.utmMedium || '').trim().slice(0, 80);
        const utmCampaign = String(raw.utmCampaign || '').trim().slice(0, 120);
        const utmTerm = String(raw.utmTerm || '').trim().slice(0, 120);
        const utmContent = String(raw.utmContent || '').trim().slice(0, 120);
        const source = classifySource({ source: utmSource, medium: utmMedium, campaign: utmCampaign, referrerHost: refHost });
        const pageTitle = String(raw.pageTitle || '').trim().slice(0, 160);
        const engagementMs = Math.max(0, Math.min(3600000, parseInt(raw.engagementMs || 0, 10) || 0));
        const tsSql = raw.timestamp && !Number.isNaN(Date.parse(raw.timestamp))
          ? toSqlIso(new Date(raw.timestamp))
          : toSqlIso(new Date());

        // Deduplicate rapid/duplicate page_view for the same session & path within 5 seconds
        if (eventName === 'page_view') {
          const dup = tx.queryOne(`
            SELECT id FROM analytics_events
            WHERE session_id = ? AND event_name = 'page_view' AND page_path = ?
              AND ABS((julianday(?) - julianday(timestamp)) * 86400) < 5
            LIMIT 1
          `, [sessionId, pagePath, tsSql]);
          if (dup) {
            tx.execute(`
              UPDATE analytics_sessions
              SET last_activity_at = ?, exit_page = ?
              WHERE session_id = ?
            `, [tsSql, pagePath, sessionId]);
            skipped++;
            continue;
          }
        }

        // Upsert visitor
        const existingVisitor = tx.queryOne('SELECT visitor_id, total_sessions FROM analytics_visitors WHERE visitor_id = ?', [visitorId]);
        const existingSession = tx.queryOne('SELECT session_id, started_at, page_views_count FROM analytics_sessions WHERE session_id = ?', [sessionId]);

        let visitorType = 'new';
        if (!existingVisitor) {
          tx.execute(`
            INSERT INTO analytics_visitors (visitor_id, first_seen_at, last_seen_at, total_sessions)
            VALUES (?, ?, ?, 1)
          `, [visitorId, tsSql, tsSql]);
          visitorType = 'new';
        } else {
          if (!existingSession) {
            tx.execute(`
              UPDATE analytics_visitors
              SET last_seen_at = ?, total_sessions = total_sessions + 1
              WHERE visitor_id = ?
            `, [tsSql, visitorId]);
            visitorType = 'returning';
          } else {
            tx.execute('UPDATE analytics_visitors SET last_seen_at = ? WHERE visitor_id = ?', [tsSql, visitorId]);
            visitorType = existingVisitor.total_sessions > 1 ? 'returning' : 'new';
          }
        }

        const isConversion = (eventName === 'booking_confirmed' || eventName === 'payment_successful') ? 1 : 0;

        if (!existingSession) {
          tx.execute(`
            INSERT INTO analytics_sessions (
              session_id, visitor_id, started_at, last_activity_at, landing_page, exit_page,
              application_source, visitor_type, device_category, browser_category,
              source, medium, campaign, utm_term, utm_content, referrer_host,
              country, region, city, page_views_count, duration_seconds, converted
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
          `, [
            sessionId, visitorId, tsSql, tsSql, pagePath, pagePath,
            appSource, visitorType, deviceCategory, browserCategory,
            source, utmMedium, utmCampaign, utmTerm, utmContent, refHost,
            country, region, city, eventName === 'page_view' ? 1 : 0, isConversion
          ]);
        } else {
          const startedMs = Date.parse(existingSession.started_at.replace(' ', 'T') + 'Z');
          const curMs = Date.parse(tsSql.replace(' ', 'T') + 'Z');
          const durSec = (!Number.isNaN(startedMs) && !Number.isNaN(curMs)) ? Math.max(0, Math.round((curMs - startedMs) / 1000)) : 0;
          tx.execute(`
            UPDATE analytics_sessions
            SET last_activity_at = ?,
                exit_page = CASE WHEN ? = 'page_view' THEN ? ELSE exit_page END,
                page_views_count = page_views_count + ?,
                duration_seconds = MAX(duration_seconds, ?),
                converted = MAX(converted, ?)
            WHERE session_id = ?
          `, [tsSql, eventName, pagePath, eventName === 'page_view' ? 1 : 0, durSec, isConversion, sessionId]);
        }

        const evtId = crypto.randomUUID ? crypto.randomUUID() : ('ae-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8));
        tx.execute(`
          INSERT INTO analytics_events (
            id, event_name, timestamp, session_id, visitor_id, user_id,
            page_path, page_title, referrer_host, source, medium, campaign,
            utm_term, utm_content, device_category, browser_category,
            application_source, engagement_ms, consent_status, meta_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'granted', ?)
        `, [
          evtId, eventName, tsSql, sessionId, visitorId, raw.userId || null,
          pagePath, pageTitle, refHost, source, utmMedium, utmCampaign,
          utmTerm, utmContent, deviceCategory, browserCategory,
          appSource, engagementMs, raw.meta ? JSON.stringify(raw.meta).slice(0, 600) : null
        ]);
        accepted++;
      }
    });

    return { accepted, skipped };
  }

  countConfirmedBookingsBetween(startSql, endSql) {
    let total = 0;
    const queries = [
      `SELECT COUNT(*) as c FROM hotel_booking_requests WHERE status IN ('confirmed', 'paid', 'completed', 'active') AND created_at BETWEEN ? AND ?`,
      `SELECT COUNT(*) as c FROM cab_bookings WHERE status IN ('confirmed', 'accepted', 'in_progress', 'completed') AND created_at BETWEEN ? AND ?`,
      `SELECT COUNT(*) as c FROM travel_bookings WHERE status IN ('confirmed', 'in_progress', 'completed') AND created_at BETWEEN ? AND ?`,
      `SELECT COUNT(*) as c FROM vacation_bookings WHERE status IN ('confirmed', 'in_progress', 'completed') AND created_at BETWEEN ? AND ?`
    ];
    for (const q of queries) {
      try {
        const row = this.db.queryOne(q, [startSql, endSql]);
        total += Number((row && row.c) || 0);
      } catch (_) {}
    }
    try {
      const convSess = this.db.queryOne(`SELECT COUNT(*) as c FROM analytics_sessions WHERE converted = 1 AND started_at BETWEEN ? AND ?`, [startSql, endSql]);
      total = Math.max(total, Number((convSess && convSess.c) || 0));
    } catch (_) {}
    return total;
  }

  getRealtimeStats(actorContext) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    const cutoff = toSqlIso(new Date(Date.now() - 5 * 60 * 1000));
    const activeSessions = this.db.query(`
      SELECT session_id, visitor_id, exit_page as current_page, device_category,
             browser_category, source, application_source, duration_seconds,
             country, region, city, last_activity_at
      FROM analytics_sessions
      WHERE last_activity_at >= ?
      ORDER BY last_activity_at DESC
      LIMIT 50
    `, [cutoff]);

    const activeVisitorsRow = this.db.queryOne(`
      SELECT COUNT(DISTINCT visitor_id) as c FROM analytics_sessions WHERE last_activity_at >= ?
    `, [cutoff]);

    return {
      activeVisitors: Number((activeVisitorsRow && activeVisitorsRow.c) || 0),
      activeSessionsCount: activeSessions.length,
      windowMinutes: 5,
      sessions: activeSessions
    };
  }

  getDashboardReport({ range = '7d', startDate = '', endDate = '', granularity = 'daily' } = {}, actorContext) {
    if (!actorContext || !actorContext.isAdmin()) {
      throw new AccessControlError('Administrator privileges required');
    }
    const d = this.resolveDateRange({ range, startDate, endDate });

    // Today vs Yesterday
    const todaySess = this.db.queryOne(`SELECT COUNT(*) as sess, COUNT(DISTINCT visitor_id) as uniq FROM analytics_sessions WHERE started_at BETWEEN ? AND ?`, [d.todayStartSql, d.nowSql]) || {};
    const yestSess = this.db.queryOne(`SELECT COUNT(*) as sess, COUNT(DISTINCT visitor_id) as uniq FROM analytics_sessions WHERE started_at BETWEEN ? AND ?`, [d.yesterdayStartSql, d.yesterdayEndSql]) || {};
    const todayViews = this.db.queryOne(`SELECT COUNT(*) as c FROM analytics_events WHERE event_name = 'page_view' AND timestamp BETWEEN ? AND ?`, [d.todayStartSql, d.nowSql]) || {};
    const yestViews = this.db.queryOne(`SELECT COUNT(*) as c FROM analytics_events WHERE event_name = 'page_view' AND timestamp BETWEEN ? AND ?`, [d.yesterdayStartSql, d.yesterdayEndSql]) || {};

    // Selected Range New vs Returning & Total Sessions
    const rangeNew = this.db.queryOne(`SELECT COUNT(DISTINCT visitor_id) as c FROM analytics_sessions WHERE visitor_type = 'new' AND started_at BETWEEN ? AND ?`, [d.startSql, d.endSql]) || {};
    const prevNew = this.db.queryOne(`SELECT COUNT(DISTINCT visitor_id) as c FROM analytics_sessions WHERE visitor_type = 'new' AND started_at BETWEEN ? AND ?`, [d.prevStartSql, d.prevEndSql]) || {};
    const rangeRet = this.db.queryOne(`SELECT COUNT(DISTINCT visitor_id) as c FROM analytics_sessions WHERE visitor_type = 'returning' AND started_at BETWEEN ? AND ?`, [d.startSql, d.endSql]) || {};
    const prevRet = this.db.queryOne(`SELECT COUNT(DISTINCT visitor_id) as c FROM analytics_sessions WHERE visitor_type = 'returning' AND started_at BETWEEN ? AND ?`, [d.prevStartSql, d.prevEndSql]) || {};

    // This Month vs Previous Month
    const monthVisitors = this.db.queryOne(`SELECT COUNT(DISTINCT visitor_id) as c FROM analytics_sessions WHERE started_at BETWEEN ? AND ?`, [d.monthStartSql, d.nowSql]) || {};
    const prevMonthVisitors = this.db.queryOne(`SELECT COUNT(DISTINCT visitor_id) as c FROM analytics_sessions WHERE started_at BETWEEN ? AND ?`, [d.prevMonthStartSql, d.prevMonthEndSql]) || {};

    // Active Visitors Right Now
    const rt = this.getRealtimeStats(actorContext);
    const prevCutoffStart = toSqlIso(new Date(Date.now() - 10 * 60 * 1000));
    const prevCutoffEnd = toSqlIso(new Date(Date.now() - 5 * 60 * 1000));
    const prevRtRow = this.db.queryOne(`SELECT COUNT(DISTINCT visitor_id) as c FROM analytics_sessions WHERE last_activity_at BETWEEN ? AND ?`, [prevCutoffStart, prevCutoffEnd]) || {};

    // Conversion Rate (selected range vs previous period)
    const rangeSessionsCount = Number((this.db.queryOne(`SELECT COUNT(*) as c FROM analytics_sessions WHERE started_at BETWEEN ? AND ?`, [d.startSql, d.endSql]) || {}).c || 0);
    const prevSessionsCount = Number((this.db.queryOne(`SELECT COUNT(*) as c FROM analytics_sessions WHERE started_at BETWEEN ? AND ?`, [d.prevStartSql, d.prevEndSql]) || {}).c || 0);
    const rangeBookings = this.countConfirmedBookingsBetween(d.startSql, d.endSql);
    const prevBookings = this.countConfirmedBookingsBetween(d.prevStartSql, d.prevEndSql);
    const curConvRate = rangeSessionsCount > 0 ? Math.min(100, Math.round((rangeBookings / rangeSessionsCount) * 1000) / 10) : 0;
    const prevConvRate = prevSessionsCount > 0 ? Math.min(100, Math.round((prevBookings / prevSessionsCount) * 1000) / 10) : 0;

    // Time-series grouping
    let bucketExpr = "substr(started_at, 1, 10)";
    let evtBucketExpr = "substr(timestamp, 1, 10)";
    if (granularity === 'weekly') {
      bucketExpr = "strftime('%Y-W%W', started_at)";
      evtBucketExpr = "strftime('%Y-W%W', timestamp)";
    } else if (granularity === 'monthly') {
      bucketExpr = "substr(started_at, 1, 7)";
      evtBucketExpr = "substr(timestamp, 1, 7)";
    }

    const sessionSeries = this.db.query(`
      SELECT ${bucketExpr} as bucket,
             COUNT(*) as sessions,
             COUNT(DISTINCT visitor_id) as visitors,
             SUM(CASE WHEN visitor_type = 'new' THEN 1 ELSE 0 END) as new_visitors,
             SUM(CASE WHEN visitor_type = 'returning' THEN 1 ELSE 0 END) as returning_visitors,
             SUM(CASE WHEN application_source = 'website' THEN 1 ELSE 0 END) as website_sessions,
             SUM(CASE WHEN application_source = 'pwa' THEN 1 ELSE 0 END) as pwa_sessions,
             SUM(CASE WHEN converted = 1 THEN 1 ELSE 0 END) as conversions
      FROM analytics_sessions
      WHERE started_at BETWEEN ? AND ?
      GROUP BY bucket
      ORDER BY bucket ASC
    `, [d.startSql, d.endSql]);

    const viewSeries = this.db.query(`
      SELECT ${evtBucketExpr} as bucket, COUNT(*) as page_views
      FROM analytics_events
      WHERE event_name = 'page_view' AND timestamp BETWEEN ? AND ?
      GROUP BY bucket
      ORDER BY bucket ASC
    `, [d.startSql, d.endSql]);
    const viewsMap = new Map(viewSeries.map(r => [r.bucket, Number(r.page_views || 0)]));

    const timeSeries = sessionSeries.map(r => ({
      bucket: r.bucket,
      visitors: Number(r.visitors || 0),
      sessions: Number(r.sessions || 0),
      pageViews: viewsMap.get(r.bucket) || 0,
      newVisitors: Number(r.new_visitors || 0),
      returningVisitors: Number(r.returning_visitors || 0),
      websiteSessions: Number(r.website_sessions || 0),
      pwaSessions: Number(r.pwa_sessions || 0),
      conversions: Number(r.conversions || 0),
      conversionRatePct: r.sessions > 0 ? Math.round((r.conversions / r.sessions) * 1000) / 10 : 0
    }));

    // Traffic Sources
    const trafficSources = this.db.query(`
      SELECT source,
             COUNT(DISTINCT visitor_id) as visitors,
             COUNT(*) as sessions,
             SUM(CASE WHEN converted = 1 THEN 1 ELSE 0 END) as conversions
      FROM analytics_sessions
      WHERE started_at BETWEEN ? AND ?
      GROUP BY source
      ORDER BY sessions DESC
    `, [d.startSql, d.endSql]).map(r => ({
      source: r.source,
      visitors: Number(r.visitors || 0),
      sessions: Number(r.sessions || 0),
      conversions: Number(r.conversions || 0),
      conversionRatePct: r.sessions > 0 ? Math.round((r.conversions / r.sessions) * 1000) / 10 : 0
    }));

    // Visitor Locations (Coarse Geo)
    const locations = this.db.query(`
      SELECT country, region, city,
             COUNT(DISTINCT visitor_id) as visitors,
             COUNT(*) as sessions
      FROM analytics_sessions
      WHERE started_at BETWEEN ? AND ?
      GROUP BY country, region, city
      ORDER BY sessions DESC
      LIMIT 25
    `, [d.startSql, d.endSql]);

    // Top Pages
    const totalRangeSessions = Math.max(1, rangeSessionsCount);
    const exitCounts = this.db.query(`
      SELECT exit_page, COUNT(*) as exits
      FROM analytics_sessions
      WHERE started_at BETWEEN ? AND ?
      GROUP BY exit_page
    `, [d.startSql, d.endSql]);
    const exitMap = new Map(exitCounts.map(r => [r.exit_page, Number(r.exits || 0)]));

    const topPages = this.db.query(`
      SELECT page_path as pagePath,
             MAX(page_title) as pageTitle,
             COUNT(*) as views,
             COUNT(DISTINCT visitor_id) as uniqueVisitors,
             ROUND(AVG(CASE WHEN engagement_ms > 0 THEN engagement_ms ELSE NULL END) / 1000.0, 1) as avgEngagementSec
      FROM analytics_events
      WHERE event_name = 'page_view' AND timestamp BETWEEN ? AND ?
      GROUP BY page_path
      ORDER BY views DESC
      LIMIT 20
    `, [d.startSql, d.endSql]).map(p => {
      const exits = exitMap.get(p.pagePath) || 0;
      const exitPct = p.views > 0 ? Math.min(100, Math.round((exits / totalRangeSessions) * 1000) / 10) : 0;
      const convCount = Number((this.db.queryOne(`
        SELECT COUNT(*) as c FROM analytics_events
        WHERE event_name IN ('booking_confirmed', 'booking_submitted')
          AND page_path = ? AND timestamp BETWEEN ? AND ?
      `, [p.pagePath, d.startSql, d.endSql]) || {}).c || 0);
      return {
        pagePath: p.pagePath,
        pageTitle: p.pageTitle || p.pagePath,
        views: Number(p.views || 0),
        uniqueVisitors: Number(p.uniqueVisitors || 0),
        avgEngagementSec: Number(p.avgEngagementSec || 0),
        exitPct,
        conversions: convCount
      };
    });

    // Booking Funnel
    const funnelRows = this.db.query(`
      SELECT event_name, COUNT(DISTINCT session_id) as sessions, COUNT(*) as events
      FROM analytics_events
      WHERE timestamp BETWEEN ? AND ?
        AND event_name IN (${FUNNEL_STEPS.map(() => '?').join(',')})
      GROUP BY event_name
    `, [d.startSql, d.endSql, ...FUNNEL_STEPS.map(s => s.key)]);
    const funnelMap = new Map(funnelRows.map(r => [r.event_name, { sessions: Number(r.sessions || 0), events: Number(r.events || 0) }]));

    const funnel = FUNNEL_STEPS.map(s => ({
      step: s.key,
      label: s.label,
      sessions: (funnelMap.get(s.key) || {}).sessions || 0,
      events: (funnelMap.get(s.key) || {}).events || 0
    }));

    const searchCount = (funnelMap.get('search_initiated') || {}).sessions || 0;
    const formStartedCount = (funnelMap.get('booking_form_started') || {}).sessions || 0;
    const submittedCount = (funnelMap.get('booking_submitted') || {}).sessions || 0;
    const payInitCount = (funnelMap.get('payment_initiated') || {}).sessions || 0;
    const paySuccCount = (funnelMap.get('payment_successful') || {}).sessions || 0;
    const confirmedCount = Math.max((funnelMap.get('booking_confirmed') || {}).sessions || 0, rangeBookings);

    // Device & Platform breakdown
    const devices = this.db.query(`
      SELECT device_category as label, COUNT(*) as sessions
      FROM analytics_sessions WHERE started_at BETWEEN ? AND ?
      GROUP BY device_category ORDER BY sessions DESC
    `, [d.startSql, d.endSql]);

    const platforms = this.db.query(`
      SELECT application_source as label, COUNT(*) as sessions, COUNT(DISTINCT visitor_id) as visitors
      FROM analytics_sessions WHERE started_at BETWEEN ? AND ?
      GROUP BY application_source ORDER BY sessions DESC
    `, [d.startSql, d.endSql]);

    return {
      dataSource: {
        primary: 'First-Party Analytics Engine',
        ga4Configured: Boolean(process.env.GA4_MEASUREMENT_ID),
        ga4MeasurementId: process.env.GA4_MEASUREMENT_ID || null,
        retentionDays: 90
      },
      range: { key: d.range, startSql: d.startSql, endSql: d.endSql, granularity },
      metrics: {
        totalVisitorsToday: calcDelta(todaySess.sess || 0, yestSess.sess || 0),
        uniqueVisitorsToday: calcDelta(todaySess.uniq || 0, yestSess.uniq || 0),
        totalPageViewsToday: calcDelta(todayViews.c || 0, yestViews.c || 0),
        activeVisitorsNow: calcDelta(rt.activeVisitors || 0, prevRtRow.c || 0),
        newVisitors: calcDelta(rangeNew.c || 0, prevNew.c || 0),
        returningVisitors: calcDelta(rangeRet.c || 0, prevRet.c || 0),
        totalVisitorsThisMonth: calcDelta(monthVisitors.c || 0, prevMonthVisitors.c || 0),
        bookingConversionRate: calcDelta(curConvRate, prevConvRate)
      },
      realtime: rt,
      timeSeries,
      trafficSources,
      locations,
      topPages,
      devices,
      platforms,
      funnel: {
        steps: funnel,
        confirmedBookingsSourceOfTruth: rangeBookings,
        searchToBookingPct: searchCount > 0 ? Math.round((confirmedCount / searchCount) * 1000) / 10 : 0,
        bookingAbandonmentPct: formStartedCount > 0 ? Math.max(0, Math.round(((formStartedCount - submittedCount) / formStartedCount) * 1000) / 10) : 0,
        paymentAbandonmentPct: payInitCount > 0 ? Math.max(0, Math.round(((payInitCount - paySuccCount) / payInitCount) * 1000) / 10) : 0
      }
    };
  }

  exportCsv(opts = {}, actorContext) {
    const report = this.getDashboardReport(opts, actorContext);
    const lines = ['Section,Name,Visitors,Sessions,PageViews_or_Conversions,ConversionRatePct'];
    for (const s of report.trafficSources) {
      lines.push(`TrafficSource,"${String(s.source).replace(/"/g, '""')}",${s.visitors},${s.sessions},${s.conversions},${s.conversionRatePct}`);
    }
    for (const p of report.topPages) {
      lines.push(`TopPage,"${String(p.pagePath).replace(/"/g, '""')}",${p.uniqueVisitors},${p.views},${p.conversions},${p.exitPct}`);
    }
    for (const l of report.locations) {
      lines.push(`Location,"${[l.country, l.region, l.city].filter(Boolean).join(' / ').replace(/"/g, '""')}",${l.visitors},${l.sessions},0,0`);
    }
    for (const t of report.timeSeries) {
      lines.push(`TimeSeries,"${t.bucket}",${t.visitors},${t.sessions},${t.pageViews},${t.conversionRatePct}`);
    }
    return lines.join('\n');
  }

  purgeOldEvents(days = 90) {
    const cutoff = toSqlIso(new Date(Date.now() - Math.max(7, days) * 86400000));
    this.db.execute('DELETE FROM analytics_events WHERE timestamp < ?', [cutoff]);
    this.db.execute('DELETE FROM analytics_sessions WHERE last_activity_at < ?', [cutoff]);
    return { purgedBefore: cutoff };
  }
}

module.exports = { AnalyticsService, FUNNEL_STEPS, sanitizePath, classifySource };
