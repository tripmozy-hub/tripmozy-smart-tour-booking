// ============================================================================
// TripMozy Place Photo Resolver
// Maps packages, tours & treks to verified unique destination photography in
// /images/*.jpg while preserving any custom admin-uploaded images (data URLs
// or custom external/uploaded paths).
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

// Exact per-package photo overrides so multiple packages in the same region
// each display a distinct real landmark photo.
const PACKAGE_ID_PHOTO_OVERRIDES = Object.freeze({
  // Himachal & Manali variants
  'himachal-adventure': '/images/vac-manali.jpg',
  'ftc_manali_05': '/images/vac-manali-atal.jpg',
  'tour_pkg_21': '/images/vac-himachal-dharamshala.jpg',
  'tour_pkg_54': '/images/vac-shimla.jpg',
  'tour_pkg_55': '/images/vac-jibhi.jpg',

  // Kerala variants
  'kerala-backwaters': '/images/circuit-kerala.jpg',
  'ftc_kerala_04': '/images/vac-munnar.jpg',

  // Kashmir variants (7 distinct views)
  'kashmir-alpine': '/images/circuit-kashmir.jpg',
  'ftc_kashmir_01': '/images/vac-kashmir-shikara.jpg',
  'tour_pkg_04': '/images/vac-kashmir-tulip.jpg',
  'tour_pkg_57': '/images/vac-kashmir-gulmarg.jpg',
  'tour_pkg_58': '/images/vac-kashmir-pahalgam.jpg',
  'tour_pkg_59': '/images/vac-kashmir-sonamarg.jpg',
  'tour_pkg_66': '/images/vac-kashmir-doodhpathri.jpg',

  // Goa variants
  'goa-coastal': '/images/circuit-goa.jpg',
  'ftc_goa_02': '/images/vac-goa-palolem.jpg',
  'tour_pkg_22': '/images/vac-goa-dudhsagar.jpg',

  // Rajasthan variants
  'udaipur-heritage': '/images/circuit-rajasthan.jpg',
  'ftc_rajasthan_03': '/images/vac-jaisalmer.jpg',

  // Dubai variants
  'dubai-international': '/images/vac-dubai.jpg',
  'tour_pkg_31': '/images/vac-dubai-desert.jpg',

  // Purulia / Jhargram variants
  'tour_pkg_01': '/images/dest-ajodhya.jpg',
  'tour_pkg_47': '/images/dest-jhargram.jpg',
  'tour_pkg_62': '/images/dest-purulia-bamni.jpg',

  // Nepal variants
  'tour_pkg_02': '/images/dest-nepal.jpg',
  'tour_pkg_05': '/images/dest-nepal-kathmandu.jpg',
  'tour_pkg_56': '/images/dest-nepal-annapurna.jpg',

  // Darjeeling & Sikkim variants
  'tour_pkg_16': '/images/dest-darjeeling.jpg',
  'tour_pkg_19': '/images/dest-dawaipani.jpg',
  'tour_pkg_67': '/images/dest-lava-rishop.jpg',
  'tour_pkg_20': '/images/dest-sikkim.jpg',
  'tour_pkg_50': '/images/dest-sikkim-pelling.jpg',

  // Vietnam variants
  'tour_pkg_23': '/images/dest-vietnam-hanoi.jpg',
  'tour_pkg_25': '/images/dest-vietnam-phuquoc.jpg',
  'tour_pkg_32': '/images/dest-vietnam.jpg',

  // Thailand variants
  'tour_pkg_28': '/images/dest-thailand.jpg',
  'tour_pkg_29': '/images/dest-thailand-bangkok.jpg',
  'tour_pkg_30': '/images/dest-thailand-pattaya.jpg',
  'tour_pkg_34': '/images/dest-thailand-krabi.jpg',
  'tour_pkg_35': '/images/dest-thailand-phuket.jpg',

  // Bali variants
  'tour_pkg_33': '/images/dest-bali.jpg',
  'tour_pkg_36': '/images/dest-bali-ubud.jpg',

  // Kailash / Om Parvat variants
  'tour_pkg_37': '/images/dest-kinnar-kailash.jpg',
  'tour_pkg_38': '/images/dest-shrikhand.jpg',
  'tour_pkg_39': '/images/dest-manimahesh.jpg',
  'tour_pkg_60': '/images/dest-panchachuli.jpg',
  'tour_pkg_61': '/images/dest-kailash.jpg',

  // Leh Ladakh variants
  'tour_pkg_42': '/images/dest-ladakh.jpg',
  'tour_pkg_43': '/images/dest-ladakh-nubra.jpg',
  'tour_pkg_49': '/images/dest-ladakh-leh.jpg',

  // Odisha variants
  'tour_pkg_45': '/images/dest-keonjhar.jpg',
  'tour_pkg_51': '/images/dest-odisha.jpg',

  // Treks (distinct photos for Hampta Pass & Kedarkantha variants)
  'trek-hampta-pass': '/images/trek-hampta-pass.jpg',
  'tour_pkg_18': '/images/trek-hampta-chandratal.jpg',
  'trek-kedarkantha': '/images/trek-kedarkantha.jpg',
  'tour_pkg_12': '/images/hero-himalaya.jpg'
});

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
  return LEGACY_PLACEHOLDERS.has(clean);
}

function isAutoManagedLocalPhoto(imageUrl) {
  const clean = String(imageUrl || '').trim();
  return !clean || /^\/images\/(?:hero|circuit|vac|dest|trek)-[^/]+\.jpg$/i.test(clean);
}

function resolvePlacePhoto({ id = '', title = '', destination = '', currentImageUrl = '', fallback = '/images/hero-himalaya.jpg' } = {}) {
  const clean = String(currentImageUrl || '').trim();
  if (id && PACKAGE_ID_PHOTO_OVERRIDES[id] && isAutoManagedLocalPhoto(clean)) {
    return PACKAGE_ID_PHOTO_OVERRIDES[id];
  }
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
  PACKAGE_ID_PHOTO_OVERRIDES,
  PLACE_PHOTO_RULES,
  isLegacyPlaceholder,
  resolvePlacePhoto
};
