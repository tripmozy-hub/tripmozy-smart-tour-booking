// ============================================================================
// TripMozy Place Photo Resolver
// Maps legacy generic placeholder images on tours, vacations & treks to
// verified local destination photography in /images/*.jpg while preserving
// any custom admin-uploaded images (data URLs, custom /images/, or HTTPS URLs).
// ============================================================================

const LEGACY_PLACEHOLDERS = new Set([
  '',
  '/images/hero-himalaya.jpg',
  '/images/circuit-goa.jpg',
  '/images/hero-jaipur-palace.jpg',
  '/images/circuit-kerala.jpg',
  '/images/circuit-kashmir.jpg',
  '/images/circuit-golden-triangle.jpg',
  '/images/circuit-rajasthan.jpg'
]);

// Ordered from most specific (exact trek / landmark / region) to broader region
const PLACE_PHOTO_RULES = [
  // Specific Treks
  { pattern: /\bhampta\b/i, image: '/images/trek-hampta-pass.jpg' },
  { pattern: /\bkedarkantha\b/i, image: '/images/trek-kedarkantha.jpg' },
  { pattern: /\bvalley of flowers\b|\bhemkund\b/i, image: '/images/trek-valley-of-flowers.jpg' },
  { pattern: /\btriund\b|\bdharamshala\b|\bmcleod\b/i, image: '/images/trek-triund-ridge.jpg' },
  { pattern: /\bgaumukh\b|\btapovan\b|\bgangotri\b/i, image: '/images/trek-gaumukh.jpg' },
  { pattern: /\bkanamo\b/i, image: '/images/trek-kanamo.jpg' },
  { pattern: /\bsainj\b|\btirthan\b/i, image: '/images/trek-sainj.jpg' },
  { pattern: /\bbeas kund\b/i, image: '/images/trek-beas-kund.jpg' },
  { pattern: /\bhar ki d(?:un|oon)\b/i, image: '/images/trek-har-ki-dun.jpg' },
  { pattern: /\bkuari\b/i, image: '/images/trek-kuari-pass.jpg' },
  { pattern: /\bbrahmatal\b/i, image: '/images/trek-brahmatal.jpg' },
  { pattern: /\bbedni\b|\bali bedni\b|\bbugyal\b/i, image: '/images/trek-bedni-bugyal.jpg' },
  { pattern: /\broopkund\b/i, image: '/images/trek-roopkund.jpg' },

  // Specific Domestic Destinations
  { pattern: /\bandaman\b|\bhavelock\b|\bradha?nagar\b/i, image: '/images/vac-andaman.jpg' },
  { pattern: /\bcoorg\b|\booty\b/i, image: '/images/vac-coorg-ooty.jpg' },
  { pattern: /\bsandakphu\b/i, image: '/images/dest-sandakphu.jpg' },
  { pattern: /\bsikkim\b|\bgangtok\b|\bpelling\b/i, image: '/images/dest-sikkim.jpg' },
  { pattern: /\bdarjeeling\b|\bdawaipani\b|\blava\b|\brishop\b/i, image: '/images/dest-darjeeling.jpg' },
  { pattern: /\bspiti\b/i, image: '/images/dest-spiti.jpg' },
  { pattern: /\bladakh\b|\bleh\b|\bmarkha\b|\bpangong\b/i, image: '/images/dest-ladakh.jpg' },
  { pattern: /\bkailash\b|\bom parvat\b|\bpanchachuli\b|\bshrikhand\b|\bmanimahesh\b|\bkinnar\b/i, image: '/images/dest-kailash.jpg' },
  { pattern: /\bkedarnath\b|\bchar dham\b|\bchardham\b/i, image: '/images/dest-kedarnath.jpg' },
  { pattern: /\bnainital\b/i, image: '/images/dest-nainital.jpg' },
  { pattern: /\brishikesh\b/i, image: '/images/dest-rishikesh.jpg' },
  { pattern: /\bvaranasi\b|\bayodhya\b|\bkashi\b/i, image: '/images/dest-varanasi.jpg' },
  { pattern: /\bagra\b|\bmathura\b|\bvrindavan\b|\btaj mahal\b|\bgolden triangle\b/i, image: '/images/circuit-golden-triangle.jpg' },
  { pattern: /\bpurulia\b|\bajodhya\b|\bjhargram\b/i, image: '/images/dest-ajodhya.jpg' },
  { pattern: /\bsundarban/i, image: '/images/dest-sundarban.jpg' },
  { pattern: /\barunachal\b|\btawang\b/i, image: '/images/dest-arunachal.jpg' },
  { pattern: /\bguwahati\b|\bshillong\b|\bkaziranga\b|\bmeghalaya\b/i, image: '/images/dest-northeast.jpg' },
  { pattern: /\btripura\b/i, image: '/images/dest-tripura.jpg' },
  { pattern: /\bkeonjhar\b|\bdaringbadi\b|\bodisha\b/i, image: '/images/dest-odisha.jpg' },
  { pattern: /\bvizag\b|\bhyderabad\b/i, image: '/images/dest-hyderabad.jpg' },
  { pattern: /\bgujarat\b|\bkutch\b/i, image: '/images/dest-gujarat.jpg' },
  { pattern: /\bmanali\b|\bsolang\b|\brohtang\b|\bshimla\b|\bkasauli\b|\bhimachal\b/i, image: '/images/vac-manali.jpg' },
  { pattern: /\bkashmir\b|\bsrinagar\b|\bgulmarg\b|\bpahalgam\b|\bdoodhpathri\b|\bvaishno\b/i, image: '/images/circuit-kashmir.jpg' },
  { pattern: /\bkerala\b|\bmunnar\b|\balleppey\b/i, image: '/images/circuit-kerala.jpg' },
  { pattern: /\bgoa\b/i, image: '/images/circuit-goa.jpg' },
  { pattern: /\budaipur\b|\bjaipur\b|\brajasthan\b|\bjodhpur\b|\bjaisalmer\b/i, image: '/images/circuit-rajasthan.jpg' },

  // International Destinations
  { pattern: /\bdubai\b|\buae\b/i, image: '/images/vac-dubai.jpg' },
  { pattern: /\bnepal\b|\bkathmandu\b|\bpokhara\b/i, image: '/images/dest-nepal.jpg' },
  { pattern: /\bvietnam\b|\bhanoi\b|\bphu quoc\b/i, image: '/images/dest-vietnam.jpg' },
  { pattern: /\bsingapore\b/i, image: '/images/dest-singapore.jpg' },
  { pattern: /\bsri lanka\b|\bsrilanka\b/i, image: '/images/dest-srilanka.jpg' },
  { pattern: /\bmalaysia\b|\bkuala lumpur\b/i, image: '/images/dest-malaysia.jpg' },
  { pattern: /\bbangkok\b|\bpattaya\b|\bphuket\b|\bkrabi\b|\bthailand\b/i, image: '/images/dest-thailand.jpg' },
  { pattern: /\bbali\b/i, image: '/images/dest-bali.jpg' }
];

function isLegacyPlaceholder(imageUrl) {
  const clean = String(imageUrl || '').trim();
  if (!clean) return true;
  if (LEGACY_PLACEHOLDERS.has(clean)) return true;
  return false;
}

function resolvePlacePhoto({ title = '', destination = '', currentImageUrl = '', fallback = '/images/hero-himalaya.jpg' } = {}) {
  const clean = String(currentImageUrl || '').trim();
  if (clean && !isLegacyPlaceholder(clean)) {
    return clean;
  }
  const haystack = `${title} ${destination}`.trim();
  for (const rule of PLACE_PHOTO_RULES) {
    if (rule.pattern.test(haystack)) {
      return rule.image;
    }
  }
  return clean || fallback;
}

module.exports = {
  LEGACY_PLACEHOLDERS,
  PLACE_PHOTO_RULES,
  isLegacyPlaceholder,
  resolvePlacePhoto
};
