// ============================================================================
// TripMozy Smart Travel Companion Service
// Activates automatically for Before Travel, During Travel, and After Travel
// stages across Cab, Tour, Vacation, and Trek bookings.
// ============================================================================

const DEFAULT_CHECKLIST_ITEMS = [
  { itemKey: 'id_proof', label: 'Government Photo ID / Aadhaar / Passport', category: 'documents' },
  { itemKey: 'booking_voucher', label: 'Offline Booking Voucher & Emergency Contacts', category: 'documents' },
  { itemKey: 'charger_powerbank', label: 'Phone Charger & Power Bank', category: 'essentials' },
  { itemKey: 'med_kit', label: 'Personal Medications & Basic First-Aid', category: 'health' },
  { itemKey: 'weather_gear', label: 'Weather-Appropriate Clothing & Comfortable Footwear', category: 'packing' }
];

const DESTINATION_GUIDES = {
  kashmir: {
    climate: 'Cool alpine weather (4°C – 16°C)',
    highlights: ['Dal Lake Shikara Ride', 'Gulmarg Gondola', 'Pahalgam Betaab Valley'],
    essentials: ['Warm layers & waterproof jacket', 'Prepaid/postpaid SIM (postpaid works best in J&K)'],
    restaurants: ['Ahdoos Restaurant (Srinagar)', 'Mughal Darbar', 'Khyber Cafe (Gulmarg)']
  },
  goa: {
    climate: 'Warm coastal breeze (24°C – 32°C)',
    highlights: ['Fort Aguada', 'Baga & Palolem Beaches', 'Fontainhas Latin Quarter'],
    essentials: ['Sunscreen, sunglasses & cotton wear', 'Cash/UPI for beach shacks'],
    restaurants: ['Fisherman’s Wharf', 'Gunpowder (Assagao)', 'Martin’s Corner']
  },
  manali: {
    climate: 'Crisp mountain air (2°C – 15°C)',
    highlights: ['Solang Valley', 'Atal Tunnel & Sissu', 'Old Manali Cafes'],
    essentials: ['Thermal layers & good grip shoes', 'Keep hydration handy at high passes'],
    restaurants: ['Johnson’s Cafe', 'Cafe 1947', 'Dylan’s Toasted & Roasted']
  },
  default: {
    climate: 'Check local forecast 24 hours before departure',
    highlights: ['Local Heritage Walk', 'Scenic Sunset Viewpoint', 'Authentic Regional Cuisine'],
    essentials: ['Carry valid photo ID for hotel check-in', 'Keep TripMozy 24x7 Helpline saved: +91 96418 66181'],
    restaurants: ['Ask your TripMozy verified partner for top local dining picks']
  }
};

function pickGuide(destination = '') {
  const low = String(destination || '').toLowerCase();
  if (low.includes('kashmir') || low.includes('srinagar')) return DESTINATION_GUIDES.kashmir;
  if (low.includes('goa')) return DESTINATION_GUIDES.goa;
  if (low.includes('manali') || low.includes('himachal') || low.includes('hampta')) return DESTINATION_GUIDES.manali;
  return DESTINATION_GUIDES.default;
}

class CompanionService {
  constructor(db, trackingService = null) {
    this.db = db;
    this.trackingService = trackingService;
  }

  computeStage(status, travelDateStr) {
    const st = String(status || '').toLowerCase();
    if (st === 'completed') return 'after_travel';
    if (['accepted', 'navigating_to_pickup', 'arrived_at_pickup', 'in_progress', 'navigating_to_destination'].includes(st)) {
      return 'during_travel';
    }
    if (travelDateStr) {
      const today = new Date().toISOString().slice(0, 10);
      if (travelDateStr === today) return 'during_travel';
      if (travelDateStr < today && st !== 'cancelled') return 'after_travel';
    }
    return 'before_travel';
  }

  getChecklist(bookingRef) {
    const saved = this.db.query('SELECT * FROM trip_companion_checklists WHERE booking_ref = ?', [bookingRef]);
    const map = new Map(saved.map(r => [r.item_key, r]));
    return DEFAULT_CHECKLIST_ITEMS.map(d => {
      const s = map.get(d.itemKey);
      return {
        itemKey: d.itemKey,
        label: d.label,
        category: d.category,
        isDone: s ? Boolean(s.is_done) : false
      };
    });
  }

  toggleChecklistItem({ bookingRef, customerId = null, itemKey, isDone }) {
    const def = DEFAULT_CHECKLIST_ITEMS.find(d => d.itemKey === itemKey);
    const label = def ? def.label : String(itemKey || 'Custom Item').slice(0, 120);
    const category = def ? def.category : 'packing';
    const doneInt = isDone ? 1 : 0;

    this.db.execute(`
      INSERT INTO trip_companion_checklists (id, booking_ref, customer_id, item_key, label, category, is_done, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(booking_ref, item_key) DO UPDATE SET is_done = excluded.is_done, updated_at = datetime('now')
    `, [this.db.uuid(), bookingRef, customerId, itemKey, label, category, doneInt]);

    return this.getChecklist(bookingRef);
  }

  submitReview({ bookingRef, customerId = null, targetType = 'captain', targetId = null, targetName = '', rating, comment = '' }) {
    const r = parseInt(rating, 10);
    if (!Number.isFinite(r) || r < 1 || r > 5) throw new Error('Rating between 1 and 5 is required');
    const cleanComment = String(comment || '').trim().slice(0, 1000);
    const id = 'rev-' + this.db.uuid().slice(0, 8);

    this.db.execute(`
      INSERT INTO trip_reviews (id, booking_ref, customer_id, target_type, target_id, target_name, rating, comment)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [id, bookingRef, customerId, String(targetType || 'captain'), targetId, targetName, r, cleanComment]);

    return { success: true, id, bookingRef, targetType, rating: r, comment: cleanComment };
  }

  getReviewsForBooking(bookingRef) {
    return this.db.query('SELECT * FROM trip_reviews WHERE booking_ref = ? ORDER BY created_at DESC', [bookingRef]);
  }

  getCompanionOverview({ customerId = null, bookingRef = null } = {}) {
    const cfg = this.trackingService ? this.trackingService.getPublicClientConfig() : { companion: { enabled: true } };
    if (cfg.companion && !cfg.companion.enabled) {
      return { enabled: false, trips: [] };
    }

    // Gather customer's cab rides & vacation/trek bookings
    const cabRides = customerId
      ? this.db.query("SELECT * FROM cab_rides WHERE customer_id = ? AND status != 'cancelled' ORDER BY created_at DESC LIMIT 10", [customerId])
      : [];
    const vacBookings = customerId
      ? this.db.query("SELECT * FROM vacation_bookings WHERE customer_id = ? AND status != 'cancelled' ORDER BY created_at DESC LIMIT 10", [customerId])
      : [];

    const trips = [
      ...cabRides.map(r => {
        const ref = r.ride_reference || r.id;
        const stage = this.computeStage(r.status, r.requested_at ? r.requested_at.slice(0, 10) : '');
        const guide = pickGuide(r.destination_address || r.pickup_address);
        return {
          bookingRef: ref,
          rideId: r.id,
          type: 'cab',
          title: `${r.pickup_address} → ${r.destination_address}`,
          destination: r.destination_address,
          travelDate: (r.requested_at || '').slice(0, 10),
          status: r.status,
          stage,
          amountINR: Number(r.estimated_fare_inr || 0),
          checklist: this.getChecklist(ref),
          reviews: this.getReviewsForBooking(ref),
          guide,
          offlineVoucher: {
            bookingRef: ref,
            pickup: r.pickup_address,
            drop: r.destination_address,
            vehicleType: r.vehicle_type,
            fareINR: Number(r.estimated_fare_inr || 0),
            helpline: '+91 96418 66181'
          }
        };
      }),
      ...vacBookings.map(v => {
        const stage = this.computeStage(v.status, v.travel_date);
        const guide = pickGuide(v.destination || v.package_title);
        const todayMs = Date.now();
        const dtMs = v.travel_date ? Date.parse(`${v.travel_date}T00:00:00Z`) : todayMs;
        const countdownDays = Math.max(0, Math.ceil((dtMs - todayMs) / 86400000));
        return {
          bookingRef: v.booking_reference,
          type: String(v.category || '').toLowerCase().includes('trek') ? 'trek' : 'vacation',
          title: v.package_title,
          destination: v.destination,
          travelDate: v.travel_date,
          returnDate: v.return_date,
          countdownDays,
          status: v.status,
          stage,
          amountINR: Number(v.total_amount_inr || 0),
          checklist: this.getChecklist(v.booking_reference),
          reviews: this.getReviewsForBooking(v.booking_reference),
          guide,
          offlineVoucher: {
            bookingRef: v.booking_reference,
            packageTitle: v.package_title,
            destination: v.destination,
            travelDate: v.travel_date,
            returnDate: v.return_date,
            pickup: v.pickup_address,
            travelers: v.num_travelers,
            totalAmountINR: Number(v.total_amount_inr || 0),
            helpline: '+91 96418 66181'
          }
        };
      })
    ];

    const selected = bookingRef ? (trips.find(t => t.bookingRef === bookingRef) || trips[0] || null) : (trips[0] || null);
    return {
      enabled: true,
      config: cfg.companion,
      selectedTrip: selected,
      trips,
      emergencyContacts: [
        { label: 'TripMozy 24x7 Concierge & Safety Desk', value: '+91 96418 66181' },
        { label: 'Support Email', value: 'tripmozy@gmail.com' },
        { label: 'National Emergency (India)', value: '112' }
      ]
    };
  }
}

module.exports = { CompanionService, DEFAULT_CHECKLIST_ITEMS };
