const fs = require('node:fs');
const path = require('node:path');

const OUT_DIR = path.join(__dirname, '..', 'public', 'images', 'covers');
const MAP_FILE = path.join(__dirname, '..', 'src', 'tours', 'package-cover-map.json');
const SOURCES_FILE = path.join(__dirname, 'package-cover-sources.json');

const UA = 'TripMozyAssetFetcher/1.0 (https://tripmozy-smart-tour-booking.vercel.app; contact: tripmozy@gmail.com)';

// Tailored search queries [primary, fallback] matching each exact card name
const TARGETS = [
  // Default Vacation Packages (7 domestic + 1 international)
  ['andaman-paradise', ['Radhanagar Beach Havelock Andaman', 'Andaman Islands tropical beach']],
  ['himachal-adventure', ['Solang Valley Manali snow mountains', 'Manali Himachal Pradesh mountains']],
  ['kerala-backwaters', ['Alleppey backwaters houseboat Kerala', 'Kerala houseboat palm trees']],
  ['kashmir-alpine', ['Gulmarg snow gondola Kashmir', 'Srinagar Kashmir mountains winter']],
  ['goa-coastal', ['Palolem Beach Goa coast', 'Goa beach sunset palm trees']],
  ['udaipur-heritage', ['Lake Pichola Udaipur palace', 'City Palace Udaipur lake']],
  ['coorg-ooty', ['Ooty tea plantations Nilgiris misty hills', 'Coorg coffee hills Karnataka']],
  ['dubai-international', ['Dubai Skyline Burj Khalifa', 'Burj Khalifa downtown Dubai night']],

  // Featured Circuits (5 domestic)
  ['ftc_kashmir_01', ['Dal Lake shikara Srinagar Kashmir', 'Dal Lake boats Kashmir']],
  ['ftc_goa_02', ['Agonda Beach Goa sea', 'South Goa beach coastline']],
  ['ftc_rajasthan_03', ['Jaisalmer Thar desert camels sunset', 'Sam sand dunes Jaisalmer Rajasthan']],
  ['ftc_kerala_04', ['Munnar tea plantations hills Kerala', 'Munnar green hills Kerala']],
  ['ftc_manali_05', ['Rohtang Pass Manali snow mountains', 'Manali Kullu valley Himalayas']],

  // Domestic India Tour Packages (Vacation Escape)
  ['tour_pkg_01', ['Ajodhya Hills Purulia West Bengal', 'Purulia hills lake West Bengal']],
  ['tour_pkg_03', ['Sandakphu Kanchenjunga sunrise', 'Sandakphu Singalila ridge view']],
  ['tour_pkg_04', ['Indira Gandhi Memorial Tulip Garden Srinagar', 'Pahalgam valley Kashmir river']],
  ['tour_pkg_10', ['Varanasi ghats Ganga sunrise', 'Dashashwamedh Ghat Varanasi']],
  ['tour_pkg_14', ['Gaumukh glacier Gangotri Uttarakhand', 'Tapovan Shivling peak Uttarakhand']],
  ['tour_pkg_16', ['Darjeeling Himalayan tea garden Kanchenjunga', 'Darjeeling hill town mountains']],
  ['tour_pkg_19', ['Darjeeling hills pine forest mist', 'West Bengal eastern Himalayas hills']],
  ['tour_pkg_20', ['Gangtok Sikkim mountain view', 'Rumtek Monastery Sikkim']],
  ['tour_pkg_21', ['Kullu Manali valley Himachal Pradesh', 'Himachal Pradesh mountain valley']],
  ['tour_pkg_22', ['Dudhsagar Falls Goa monsoon', 'Dudhsagar waterfall Goa train']],
  ['tour_pkg_37', ['Kinnaur Kailash peak Himachal Pradesh', 'Kalpa Kinnaur mountains']],
  ['tour_pkg_38', ['Shrikhand Mahadev peak Himachal', 'Kullu Himalayas snow peak']],
  ['tour_pkg_39', ['Manimahesh Lake Chamba Himachal', 'Manimahesh Kailash peak']],
  ['tour_pkg_40', ['Kedarnath Temple Uttarakhand Himalayas', 'Kedarnath shrine mountains']],
  ['tour_pkg_41', ['Key Monastery Spiti Valley', 'Spiti Valley Himachal landscape']],
  ['tour_pkg_42', ['Pangong Tso lake Ladakh', 'Pangong Lake blue water mountains']],
  ['tour_pkg_43', ['Nubra Valley Ladakh sand dunes', 'Shanti Stupa Leh Ladakh']],
  ['tour_pkg_44', ['Tawang Monastery Arunachal Pradesh', 'Tawang mountains Arunachal']],
  ['tour_pkg_45', ['Sanaghagara waterfall Keonjhar Odisha', 'Keonjhar waterfall Odisha']],
  ['tour_pkg_46', ['Kaziranga National Park Assam', 'Umiam Lake Shillong Meghalaya']],
  ['tour_pkg_47', ['Jhargram Rajbari palace West Bengal', 'Belpahari forest hills West Bengal']],
  ['tour_pkg_48', ['Naini Lake Nainital Uttarakhand', 'Nainital hill station lake']],
  ['tour_pkg_49', ['Khardung La pass Leh Ladakh', 'Lamayuru monastery Ladakh']],
  ['tour_pkg_50', ['Pelling Kanchenjunga Sikkim', 'Tsomgo Lake Gangtok Sikkim']],
  ['tour_pkg_51', ['Daringbadi pine forest Odisha', 'Odisha misty hills forest']],
  ['tour_pkg_52', ['Charminar Hyderabad dusk', 'Visakhapatnam RK Beach Andhra']],
  ['tour_pkg_53', ['Neermahal palace lake Tripura', 'Ujjayanta Palace Agartala Tripura']],
  ['tour_pkg_54', ['Shimla Ridge Christ Church Himachal', 'Kasauli hills Himachal Pradesh']],
  ['tour_pkg_55', ['Tirthan Valley Himachal Pradesh river', 'Jibhi valley Himachal forest']],
  ['tour_pkg_57', ['Pahalgam Lidder river Kashmir', 'Aru Valley Pahalgam Kashmir']],
  ['tour_pkg_58', ['Sonamarg meadow mountains Kashmir', 'Thajiwas glacier Sonamarg']],
  ['tour_pkg_59', ['Nishat Bagh Srinagar Dal Lake', 'Betaab Valley Pahalgam Kashmir']],
  ['tour_pkg_60', ['Panchachuli peaks Munsiyari Uttarakhand', 'Om Parvat Uttarakhand']],
  ['tour_pkg_61', ['Adi Kailash Jolingkong lake Uttarakhand', 'Kumaon Himalayas snow peak']],
  ['tour_pkg_62', ['Ayodhya Hills lake Purulia', 'Bamni Falls Purulia West Bengal']],
  ['tour_pkg_63', ['Sundarbans mangrove river boat Bengal', 'Sundarbans National Park river']],
  ['tour_pkg_64', ['Great Rann of Kutch white desert Gujarat', 'Somnath Temple Gujarat coast']],
  ['tour_pkg_65', ['Taj Mahal Agra sunrise', 'Prem Mandir Vrindavan Mathura']],
  ['tour_pkg_66', ['Gulmarg meadow mountains Kashmir', 'Kashmir valley alpine landscape']],
  ['tour_pkg_67', ['Lava monastery Kalimpong pine forest', 'Rishop Kanchenjunga view Bengal']],

  // International Destinations (17 tour packages + dubai-international above = 18)
  ['tour_pkg_02', ['Pashupatinath Temple Kathmandu Nepal', 'Kathmandu Durbar Square Nepal']],
  ['tour_pkg_05', ['Phewa Lake Pokhara Annapurna Nepal', 'Pokhara lake boats mountains']],
  ['tour_pkg_23', ['Hoan Kiem Lake Hanoi Vietnam', 'Hanoi Old Quarter lake']],
  ['tour_pkg_24', ['Marina Bay Sands Singapore skyline', 'Gardens by the Bay Singapore']],
  ['tour_pkg_25', ['Phu Quoc Island beach Vietnam', 'Phu Quoc sunset sea Vietnam']],
  ['tour_pkg_26', ['Sigiriya Lion Rock Sri Lanka', 'Ella Nine Arch Bridge Sri Lanka']],
  ['tour_pkg_27', ['Petronas Twin Towers Kuala Lumpur', 'Batu Caves Kuala Lumpur Malaysia']],
  ['tour_pkg_28', ['Railay Beach Krabi limestone cliffs', 'Krabi Thailand turquoise sea']],
  ['tour_pkg_29', ['Grand Palace Bangkok Thailand', 'Wat Arun Bangkok Chao Phraya']],
  ['tour_pkg_30', ['Pattaya bay beach Thailand skyline', 'Sanctuary of Truth Pattaya Thailand']],
  ['tour_pkg_31', ['Dubai desert sand dunes sunset', 'Arabian desert dunes UAE']],
  ['tour_pkg_32', ['Ha Long Bay Vietnam limestone islands', 'Halong Bay boats emerald water']],
  ['tour_pkg_33', ['Tanah Lot temple Bali sunset', 'Uluwatu Temple Bali cliff']],
  ['tour_pkg_34', ['Phi Phi Islands Maya Bay Thailand', 'Koh Phi Phi turquoise lagoon']],
  ['tour_pkg_35', ['Hong Island Krabi Thailand', 'Phuket beach coastline Thailand']],
  ['tour_pkg_36', ['Tegallalang rice terrace Ubud Bali', 'Ubud Bali green rice terraces']],
  ['tour_pkg_56', ['Boudhanath Stupa Kathmandu Nepal', 'Everest region Himalayas Nepal']],

  // Imported Treks (10 cards — note trek-10bb1bd4 markha valley keeps user's custom photo!)
  ['tour_pkg_06', ['Kanamo Peak Spiti Kibber', 'Spiti Kibber snow mountains']],
  ['tour_pkg_07', ['Sainj Valley Great Himalayan National Park', 'Shangarh meadow Sainj valley']],
  ['tour_pkg_08', ['Beas Kund lake Manali', 'Beas Kund glacier valley Himachal']],
  ['tour_pkg_09', ['Har Ki Dun valley Uttarakhand', 'Har Ki Dun snow peaks']],
  ['tour_pkg_11', ['Kuari Pass trek Uttarakhand mountains', 'Auli Nanda Devi peak Uttarakhand']],
  ['tour_pkg_12', ['Kedarkantha summit snow Uttarakhand', 'Kedarkantha winter trek']],
  ['tour_pkg_13', ['Brahmatal lake snow trek Uttarakhand', 'Brahmatal Trishul peak']],
  ['tour_pkg_15', ['Bedni Bugyal meadow Uttarakhand', 'Ali Bedni Bugyal Trishul']],
  ['tour_pkg_17', ['Roopkund lake Uttarakhand Himalayas', 'Roopkund skeleton lake trek']],
  ['tour_pkg_18', ['Hampta Pass trek Himachal Pradesh', 'Chandratal lake Spiti Himachal']],

  // Default Seeded Treks (if ever seeded in fresh DB)
  ['trek-hampta-pass', ['Chandra Taal lake Lahaul Spiti', 'Hampta Pass valley Himachal']],
  ['trek-kedarkantha', ['Kedarkantha trek sunset camp', 'Kedarkantha snow pine forest']],
  ['trek-valley-of-flowers', ['Valley of Flowers National Park Uttarakhand', 'Hemkund Sahib Uttarakhand']],
  ['trek-triund-ridge', ['Triund Dharamshala Dhauladhar mountains', 'McLeod Ganj Triund trek']]
];

const BAD_WORDS = /\b(map|flag|logo|diagram|chart|stamp|sign|poster|censored|screenshot|painting|drawing|coin|locator|coat|route|plaque|board|memorial|grave|portrait|selfie|receipt|menu|icon|sketch|vector|plan|graph|banner|collage|book|cover|ticket|cartoon|stamp|gravestone|statue|bust|newspaper|document|chart|timeline|elevation|profile|gps|track|vector)\b/i;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function fetchJsonWithRetry(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (r.ok) return r.json();
    if (r.status === 429 || r.status >= 500) {
      await sleep(1200 * (i + 1));
      continue;
    }
    throw new Error(`HTTP ${r.status} for ${url}`);
  }
  throw new Error(`Failed after retries: ${url}`);
}

async function downloadBufferWithRetry(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    if (r.ok) {
      const ab = await r.arrayBuffer();
      return Buffer.from(ab);
    }
    if (r.status === 429 || r.status >= 500) {
      await sleep(1500 * (i + 1));
      continue;
    }
    throw new Error(`HTTP ${r.status} downloading ${url}`);
  }
  throw new Error(`Failed download after retries: ${url}`);
}

function isJpeg(buf) {
  return buf && buf.length >= 8000 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

async function findCandidates(query) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=15&gsrsearch=${encodeURIComponent(query)}&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=800&format=json`;
  const data = await fetchJsonWithRetry(url);
  const pages = Object.values((data.query && data.query.pages) || {});
  const good = [];
  for (const p of pages) {
    const title = p.title || '';
    if (!/\.(jpe?g)$/i.test(title)) continue;
    if (BAD_WORDS.test(title.replace(/[_-]/g, ' '))) continue;
    const ii = p.imageinfo && p.imageinfo[0];
    if (!ii || ii.mime !== 'image/jpeg') continue;
    const w = Number(ii.width || 0);
    const h = Number(ii.height || 0);
    if (w < 640 || h < 400) continue;
    const ratio = w / h;
    if (ratio < 1.18 || ratio > 2.2) continue;
    const dlUrl = ii.thumburl || ii.url;
    if (!dlUrl) continue;
    good.push({ title, dlUrl, w, h, idx: Number(p.index || 99), ratioDiff: Math.abs(ratio - 1.55) });
  }
  good.sort((a, b) => (a.idx * 0.5 + a.ratioDiff * 2) - (b.idx * 0.5 + b.ratioDiff * 2));
  return good;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const coverMap = fs.existsSync(MAP_FILE) ? JSON.parse(fs.readFileSync(MAP_FILE, 'utf8')) : {};
  const sources = fs.existsSync(SOURCES_FILE) ? JSON.parse(fs.readFileSync(SOURCES_FILE, 'utf8')) : {};
  const usedTitles = new Set(Object.values(sources).map(s => s && s.fileTitle).filter(Boolean));
  const missing = [];

  for (const [id, queries] of TARGETS) {
    const outPath = path.join(OUT_DIR, `${id}.jpg`);
    if (fs.existsSync(outPath) && isJpeg(fs.readFileSync(outPath)) && coverMap[id]) {
      console.log(`SKIP ${id} (already downloaded)`);
      continue;
    }

    let picked = null;
    for (const q of queries) {
      try {
        const cands = await findCandidates(q);
        await sleep(220);
        for (const c of cands) {
          if (usedTitles.has(c.title)) continue;
          try {
            const buf = await downloadBufferWithRetry(c.dlUrl);
            if (isJpeg(buf) && buf.length <= 600 * 1024) {
              fs.writeFileSync(outPath, buf);
              picked = { query: q, fileTitle: c.title, sourceUrl: c.dlUrl, bytes: buf.length, w: c.w, h: c.h };
              usedTitles.add(c.title);
              break;
            }
          } catch (_) { /* try next candidate */ }
          await sleep(150);
        }
        if (picked) break;
      } catch (e) {
        console.warn(`WARN search "${q}" for ${id}: ${e.message}`);
      }
    }

    if (picked) {
      coverMap[id] = `/images/covers/${id}.jpg`;
      sources[id] = picked;
      console.log(`OK   ${id} | ${Math.round(picked.bytes / 1024)}KB | ${picked.fileTitle}`);
    } else {
      missing.push([id, queries]);
      console.error(`MISS ${id} | queries=${queries.join(' / ')}`);
    }
  }

  fs.writeFileSync(MAP_FILE, JSON.stringify(coverMap, null, 2) + '\n');
  fs.writeFileSync(SOURCES_FILE, JSON.stringify(sources, null, 2) + '\n');
  console.log(`\nDONE: ${Object.keys(coverMap).length} mapped, ${missing.length} missed.`);
  if (missing.length) {
    console.log('MISSING:', missing.map(m => m[0]).join(', '));
    process.exitCode = 1;
  }
}

main().catch(e => { console.error(e); process.exit(1); });
