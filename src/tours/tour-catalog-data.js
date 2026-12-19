// ============================================================================
// TripMozy Canonical 67-Package Tour Catalog
// Source of truth for idempotent seeding & verified package normalization
// ============================================================================

const PACKAGE_COVER_MAP = Object.freeze(require('./package-cover-map.json'));

const RAW_TOUR_PACKAGES = Object.freeze([
  {
    id: 1,
    title: 'Purulia Escape',
    location: 'Purulia',
    duration: '4 Days',
    originalPriceINR: 9499,
    priceINR: 11399,
    description: '4-day Purulia itinerary: Day 1 Adra to Baranti (Jaychandi Pahar, Baranti Lake, Garh Panchkot); Day 2 Muruguma & Turga Dam to Ayodhya Hills; Day 3 Ayodhya Hills (Bamni Falls, Turga Falls, Mayur Pahar, Khairabera Dam, Marble Lake, Upper/Lower Dam, Charida Chhau Mask Village); Day 4 Purulia drop.'
  },
  {
    id: 2,
    title: 'Nepal Tour (2 Days)',
    location: 'Nepal',
    duration: '2 Days',
    originalPriceINR: 20000,
    priceINR: 24000,
    description: 'Nature & Adventure tour in Nepal with Wifi and Mountain Bike facilities.'
  },
  {
    id: 3,
    title: 'Sandakphu Tour Package',
    location: 'Sandakphu',
    duration: '4 Days',
    originalPriceINR: 9750,
    priceINR: 11700,
    description: '3N/4D non-trek package: Day 1 NJP to Tumling via Mirik, Simana View Point, Sukhiapokhri; Day 2 Tumling to Sandakphu via Gairibas, Kalipokhri, Bikeybhanjang (Sleeping Buddha view); Day 3 Sandakphu to Tumling; Day 4 Tumling to NJP.'
  },
  {
    id: 4,
    title: 'Tulip – Doodhpathri – Pahalgam – Vaishno Devi',
    location: 'Jammu & Kashmir',
    duration: '10 Days',
    originalPriceINR: 17999,
    priceINR: 21599,
    description: '2026 departures (Mar 14/22/30, Apr 7/16); Howrah to Jammu to Srinagar (Sonamarg, Gulmarg, Doodhpathri) to Pahalgam to Katra (Vaishno Devi) to Howrah; includes sleeper train, rooms, and 4 Bengali meals daily.'
  },
  {
    id: 5,
    title: 'Nepal Tour (6 Days)',
    location: 'Nepal',
    duration: '6 Days',
    originalPriceINR: 21999,
    priceINR: 26399,
    description: 'Day 1 Raxaul to Kathmandu; Day 2 Kathmandu (Pashupatinath, Swayambhunath, Boudhanath, Budhanilkanth); Day 3 Manakamana to Pokhara; Day 4 Pokhara (Phewa Lake, Mountain Museum, temples, caves); Day 5 Chitwan Safari & Tharu dance; Day 6 Raxaul drop.'
  },
  {
    id: 6,
    title: 'Kanamo Peak Trek',
    location: 'Manali, Himachal Pradesh',
    duration: '7 Days',
    originalPriceINR: 13500,
    priceINR: 16200,
    description: 'Day 1 Manali to Kaza; Day 2 Kaza to Kibber; Day 3 Acclimatization at Kibber; Day 4 Kibber to Kanamo Base Camp; Day 5 Base Camp to Kanamo Peak; Day 6 Base Camp to Kaza via Kibber; Day 7 Drive to Manali.'
  },
  {
    id: 7,
    title: 'Sainj Valley Trek',
    location: 'Himachal Pradesh',
    duration: '2 Days',
    originalPriceINR: 3000,
    priceINR: 3600,
    description: 'Day 1 Assemble at Aut (4–5 hrs); Day 2 Tindadhar to Pundrik Lake and return to Ropa (4 hrs).'
  },
  {
    id: 8,
    title: 'Beas Kund Trek',
    location: 'Manali, Himachal Pradesh',
    duration: '4 Days',
    originalPriceINR: 4500,
    priceINR: 5400,
    description: 'Day 1 Manali–Solang–Dhundi; Day 2 Dhundi–Bakarthach; Day 3 Bakarthach–Beas Kund–Bakarthach; Day 4 Bakarthach–Solang–Manali.'
  },
  {
    id: 9,
    title: 'Har Ki Dun Trek',
    location: 'Uttarakhand',
    duration: '7 Days',
    originalPriceINR: 11000,
    priceINR: 13200,
    description: 'Garhwal Himalayas (Uttarkashi, 11,810 ft) via Dehradun/Sankri/Osla/Taluka; views of Swargarohini, Bandarpoonch, and Black Peak; best seasons Mar–Jun & Sep–mid-Jan; includes first aid, local guides, and veg+egg meals.'
  },
  {
    id: 10,
    title: 'Varanasi - Ayodhya',
    location: 'Uttar Pradesh',
    duration: '5 Days',
    originalPriceINR: 11900,
    priceINR: 14280,
    description: ''
  },
  {
    id: 11,
    title: 'Kuari Pass Trek',
    location: 'Uttarakhand',
    duration: '6 Days',
    originalPriceINR: 9000,
    priceINR: 10800,
    description: 'Chamoli, Garhwal (12,200–12,516 ft); views of Nanda Ghunti & Chaukhamba; Easy–Moderate; Summer Apr–Jun & Winter; via Dehradun/Rishikesh.'
  },
  {
    id: 12,
    title: 'Kedarkantha Trek',
    location: 'Uttarakhand',
    duration: '5 Days',
    originalPriceINR: 8000,
    priceINR: 9600,
    description: 'Queen of Winter Treks (12,500 ft), Nov–Mar; Dehradun to Sankri to Juda-ka-Talab to meadows & summit.'
  },
  {
    id: 13,
    title: 'Brahmatal Trek',
    location: 'Uttarakhand',
    duration: '6 Days',
    originalPriceINR: 8000,
    priceINR: 9600,
    description: 'Easy–Moderate winter trek in Chamoli from Lohajung; Bekaltal & Brahmatal lakes; views of Mt. Trishul & Nandaghunti; Dec–Mar & May–Oct.'
  },
  {
    id: 14,
    title: 'Gaumukh Tapovan',
    location: 'Uttarakhand',
    duration: '7 Days',
    originalPriceINR: 16000,
    priceINR: 19200,
    description: 'Uttarkashi Garhwal (~13,000 ft), Ganga origin at Gaumukh & Tapovan meadow; views of Mt. Shivling & Bhagirathi sisters; Moderate–Difficult; May–Jun & Sep–Oct.'
  },
  {
    id: 15,
    title: 'Ali Bedni Bugyal Trek',
    location: 'Uttarakhand',
    duration: '6 Days',
    originalPriceINR: 11000,
    priceINR: 13200,
    description: 'Twin alpine meadows (Bugyals) of Uttarakhand; oak, pine, deodar, and conifer forests opening to 360-degree panoramic mountain views.'
  },
  {
    id: 16,
    title: 'Darjeeling Tour Package',
    location: 'Darjeeling',
    duration: '4 Days',
    originalPriceINR: 7400,
    priceINR: 8880,
    description: ''
  },
  {
    id: 17,
    title: 'Roopkund Trek',
    location: 'Uttarakhand',
    duration: '8 Days',
    originalPriceINR: 21000,
    priceINR: 25200,
    description: 'Skeleton Lake near Mt. Trishul via Ali & Bedni Bugyal meadows (note: currently closed by Uttarakhand Govt for biodiversity protection).'
  },
  {
    id: 18,
    title: 'Hampta Pass Trek',
    location: 'Himachal Pradesh',
    duration: '5 Days',
    originalPriceINR: 12850,
    priceINR: 15420,
    description: 'Day 1 Manali–Jobra–Chhika; Day 2 Chhika–Balu Ka Ghera; Day 3 via Hampta Pass (14,100 ft)–Shea Goru; Day 4 Chatru & Chandratal (14,100 ft); Day 5 Chatru–Manali.'
  },
  {
    id: 19,
    title: 'Dawaipani Tour Package',
    location: 'Dawaipani, Darjeeling',
    duration: '3 Days',
    originalPriceINR: 6000,
    priceINR: 7200,
    description: '2N/3D, min 6 persons; NJP to Dawaipani Homestay; Lamahata Eco Park, Pesok Tea Garden, Takdah, Tinchule; drop NJP; includes food, lodging, and Bolero/Sumo.'
  },
  {
    id: 20,
    title: 'Sikkim & Darjeeling Tour Package',
    location: 'Sikkim & Darjeeling',
    duration: '6 Days',
    originalPriceINR: 14500,
    priceINR: 17400,
    description: 'NJP to Gangtok (Nathula Pass, Tsomgo Lake, Baba Mandir, 7-Point) to Darjeeling to NJP; includes lodging, meals, and transfers.'
  },
  {
    id: 21,
    title: 'Himachal Tour',
    location: 'Himachal Pradesh',
    duration: '10 Days',
    originalPriceINR: 13650,
    priceINR: 16380,
    description: '9N/10D Howrah–Howrah (2026 departures Apr–Dec); Chandigarh–Shimla–Kufri–Mandi–Manali–Solang–Kasol–Manikaran–Chandigarh.'
  },
  {
    id: 22,
    title: 'Goa Monsoon Trip',
    location: 'Goa',
    duration: '3 Days',
    originalPriceINR: 7500,
    priceINR: 9000,
    description: 'Aug 13–19 Shalimar–Goa; 3N 3-star hotel with pool, North & South Goa AC sightseeing, 3D Bengali meals, and pickup/drop.'
  },
  {
    id: 23,
    title: 'Vietnam - Hanoi',
    location: 'Vietnam',
    duration: '5 Days',
    originalPriceINR: 47500,
    priceINR: 57000,
    description: 'Day 1–2 Hanoi city tour; Day 3 Ninh Binh (Hoa Lu, Ngo Dong boat ride); Day 4 Halong Bay 4-star day cruise; Day 5 Departure.'
  },
  {
    id: 24,
    title: 'Singapore Tour',
    location: 'Singapore',
    duration: '5 Days',
    originalPriceINR: 75500,
    priceINR: 90600,
    description: 'Day 1 Night Safari; Day 2 City Tour & Gardens by the Bay; Day 3 Sentosa (Cable Car, Wing of Time, Madame Tussauds, Marvel 4D); Day 4 Universal Studios; Day 5 Departure.'
  },
  {
    id: 25,
    title: 'Vietnam - Phu Quoc Tour',
    location: 'Vietnam',
    duration: '5 Days',
    originalPriceINR: 55500,
    priceINR: 66600,
    description: 'Day 1 Arrival; Day 2 4-Island Canoe, Sea Walker, Thom Island Aquatopia, cable car; Day 3 Vinpearl Safari, VinWonder, Teddy Bear Museum, Grand World; Day 4 Starfish Beach, Kiss of the Sea show; Day 5 Departure.'
  },
  {
    id: 26,
    title: 'Sri Lanka Tour',
    location: 'Sri Lanka',
    duration: '8 Days',
    originalPriceINR: 81500,
    priceINR: 97800,
    description: '8D/7N Land Tour: Colombo to Dambulla (Pinnawala, Cave Temple) to Kandy (Sigiriya, Temple of the Tooth) to Nuwara Eliya to Ella to Bentota to Colombo.'
  },
  {
    id: 27,
    title: 'Malaysia Tour',
    location: 'Malaysia',
    duration: '6 Days',
    originalPriceINR: 31500,
    priceINR: 37800,
    description: "Kuala Lumpur City Tour (Istana Negara, Petronas) and Melaka Day Tour (Dutch Square, St Paul's, Chinatown)."
  },
  {
    id: 28,
    title: 'Bangkok - Pattaya - Phuket - Krabi Tour',
    location: 'Bangkok',
    duration: '9 Days',
    originalPriceINR: 57500,
    priceINR: 69000,
    description: ''
  },
  {
    id: 29,
    title: 'Bangkok - Pattaya Tour 5 Days',
    location: 'Bangkok - Pattaya',
    duration: '5 Days',
    originalPriceINR: 30500,
    priceINR: 36600,
    description: 'Day 1 Bangkok to Pattaya (Tiger Park, Alcazar Show); Day 2 Coral Island; Day 3 Pattaya City Tour to Bangkok, Chao Phraya Cruise; Day 4 Jungle Safari & Marine Park; Day 5 Departure.'
  },
  {
    id: 30,
    title: 'Bangkok - Pattaya Tour 6 Days',
    location: 'Bangkok - Pattaya',
    duration: '6 Days',
    originalPriceINR: 35500,
    priceINR: 42600,
    description: 'Day 1–2 Pattaya & Coral Island; Day 3 Pattaya City Tour; Day 4 Bangkok City Tour & Chao Phraya Cruise; Day 5 Jungle Safari & Marine Park; Day 6 Departure.'
  },
  {
    id: 31,
    title: 'Dubai Tour',
    location: 'Dubai',
    duration: '5 Days',
    originalPriceINR: 56500,
    priceINR: 67800,
    description: 'Day 1 Arrival & Dhow Cruise; Day 2 City Tour & Desert Safari; Day 3 Burj Khalifa 124th Floor, Dubai Mall, Fountain Show; Day 4 Free/Optional; Day 5 Departure.'
  },
  {
    id: 32,
    title: 'Vietnam Tour',
    location: 'Vietnam',
    duration: '8 Days',
    originalPriceINR: 63500,
    priceINR: 76200,
    description: 'Day 1–2 Ho Chi Minh & Cu Chi Tunnels; Day 3 Da Nang, Hoi An/Coconut Forest; Day 4 Ba Na Hills & Golden Bridge; Day 5 Hanoi, Ninh Binh; Day 6–7 Halong Bay overnight cruise & Hanoi city tour; Day 8 Departure.'
  },
  {
    id: 33,
    title: 'Bali Tour 5 Days',
    location: 'Bali',
    duration: '5 Days',
    originalPriceINR: 43500,
    priceINR: 52200,
    description: 'Day 1–2 Kuta, Tukad Cepung Waterfall; Day 3 Taman Ayun, Beratan Lake, Ulun Danu, Handara Gate, Wanagiri, Coffee Plantation; Day 4 Tanjung Benoa, Padang-Padang, Uluwatu, Kecak Dance, Jimbaran Dinner; Day 5 Departure.'
  },
  {
    id: 34,
    title: 'Phuket - Krabi Tour 6 Days',
    location: 'Phuket',
    duration: '6 Days',
    originalPriceINR: 43500,
    priceINR: 52200,
    description: 'Day 1 Krabi arrival; Day 2 4-Island Tour; Day 3 Transfer to Phuket & City Tour; Day 4 Phi Phi Island; Day 5 James Bond Island; Day 6 Departure.'
  },
  {
    id: 35,
    title: 'Phuket - Krabi Tour 5 Days',
    location: 'Phuket',
    duration: '5 Days',
    originalPriceINR: 37500,
    priceINR: 45000,
    description: 'Day 1 Arrival at Phuket/Krabi airport, transfer to 3-star hotel in Krabi; Day 2 4 Islands Tour (Railay Beach, Chicken Island, Poda Island) with lunch; Day 3 Transfer to Phuket, en-route Phuket City Tour; Day 4 Full-day Phi Phi Island Tour by shared boat with lunch; Day 5 Departure.'
  },
  {
    id: 36,
    title: 'Bali Tour 6 Days',
    location: 'Bali',
    duration: '6 Days',
    originalPriceINR: 47500,
    priceINR: 57000,
    description: 'Day 1 Arrival, transfer to Ubud; Day 2 Tegalalang Rice Terrace, Kintamani Volcano, Tukad Cepung Waterfall, Ubud Palace & Market; Day 3 Transfer to Kuta via Taman Ayun, Beratan Lake, Ulun Danu, Handara Gate, Wanagiri, Coffee Plantation; Day 4 Nusa Penida Tour; Day 5 Tanjung Benoa, Padang-Padang, Uluwatu, Kecak Dance, Jimbaran Dinner; Day 6 Departure.'
  },
  {
    id: 37,
    title: 'Kinnar Kailash Yatra',
    location: 'Himachal Pradesh',
    duration: '5 Days',
    originalPriceINR: 16999,
    priceINR: 20399,
    description: 'Sacred Himalayan pilgrimage trek in Kinnaur to a 79-ft natural Shivling at 15,400 ft (~32 km round trip, Moderate–Difficult, Jun–Sep). Day 1 Chandigarh to Kinnaur; Day 2 Trek to Ganesh Park; Day 3 Kinner Kailash Shivling darshan via Gufa & Gauri Kund; Day 4 Trek to Tangling Village; Day 5 Return to Chandigarh.'
  },
  {
    id: 38,
    title: 'Shrikhand Mahadev Kailash Yatra',
    location: 'Himachal Pradesh',
    duration: '5 Days',
    originalPriceINR: 21500,
    priceINR: 25800,
    description: "Pilgrimage trek in Kullu District to Lord Shiva's natural Shivling at 17,150 ft (~35 km one-way, Moderate–Difficult). Covers Chandigarh–Jaon–Thachdu–Bheemdwar (via Kali Ghati)–Shrikhand Mahadev and return."
  },
  {
    id: 39,
    title: 'Manimahesh Kailash Tour',
    location: 'Himachal Pradesh',
    duration: '5 Days',
    originalPriceINR: 14500,
    priceINR: 17400,
    description: 'Pilgrimage to Manimahesh Lake at the base of Mount Kailash in Pir Panjal range (~14 km trek, May–Oct). Day 1 Pathankot to Bharmour; Day 2 Hudsar to Dhancho; Day 3 Gauri Kund & Manimahesh Lake; Day 4 Descend to Bharmour, 84 Temples Complex; Day 5 Return to Pathankot via Chamba.'
  },
  {
    id: 40,
    title: 'Char Dham Yatra Tour',
    location: 'Uttarakhand',
    duration: '12 Days',
    originalPriceINR: 29300,
    priceINR: 35160,
    description: '12-day pilgrimage to Yamunotri, Gangotri, Kedarnath, and Badrinath with deluxe hotels and comfortable transfers (2026 dates: May 15/25, Oct 14/23).'
  },
  {
    id: 41,
    title: 'Spiti Valley Tour',
    location: 'Spiti Valley, Himachal Pradesh',
    duration: '14 Days',
    originalPriceINR: 24100,
    priceINR: 28920,
    description: '13N/14D Howrah–Howrah covering Shimla, Sarahan, Chitkul, Kalpa, Tabo/Dhankar, Kaza, Chandratal Lake via Kunzum Pass, and Manali/Solang Valley. Includes sleeper train, sharing rooms, Tempo Traveller, and 4 Bengali meals daily.'
  },
  {
    id: 42,
    title: 'Leh Ladakh 15 Days Tour',
    location: 'Leh Ladakh',
    duration: '15 Days',
    originalPriceINR: 41000,
    priceINR: 49200,
    description: 'Train from Sealdah to Jammu; covers Srinagar, Kargil (Sonamarg, Zojila, Drass), Leh (Lamayuru, Magnetic Hill), Nubra Valley (Khardung La), Siachen, Pangong Lake, Keylong/Jispa (Baralacha La), Manali (Atal Tunnel), and return train from Chandigarh to Howrah.'
  },
  {
    id: 43,
    title: 'Leh Ladakh Tour (9 Days)',
    location: 'Leh Ladakh',
    duration: '9 Days',
    originalPriceINR: 32000,
    priceINR: 38400,
    description: 'Day 1 Arrive Srinagar by flight; Day 2 Srinagar–Kargil; Day 3 Kargil–Leh; Day 4 Leh local sightseeing; Day 5 Leh–Nubra via Khardung La; Day 6 Nubra–Siachen & back; Day 7 Nubra–Pangong Lake; Day 8 Pangong–Leh via Changla Pass; Day 9 Fly Leh to Kolkata.'
  },
  {
    id: 44,
    title: 'Arunachal Tour',
    location: 'Arunachal Pradesh',
    duration: '11 Days',
    originalPriceINR: 21500,
    priceINR: 25800,
    description: 'Arunachal Pradesh & Kaziranga Tour from Howrah: Guwahati (Kamakhya Temple), Bomdila, Tawang (Sela Pass, Tawang Monastery, Madhuri Lake, Indo-China Border), Dirang, and Kaziranga (Elephant & Jeep Safari), returning from Guwahati.'
  },
  {
    id: 45,
    title: 'Keonjhar Tour',
    location: 'Keonjhar, Odisha',
    duration: '4 Days',
    originalPriceINR: 7350,
    priceINR: 8820,
    description: ''
  },
  {
    id: 46,
    title: 'Guwahati - Shillong - Kaziranga Tour',
    location: 'Guwahati',
    duration: '9 Days',
    originalPriceINR: 17499,
    priceINR: 20999,
    description: ''
  },
  {
    id: 47,
    title: 'Jhargram Tour',
    location: 'Jhargram',
    duration: '3 Days',
    originalPriceINR: 6000,
    priceINR: 7200,
    description: ''
  },
  {
    id: 48,
    title: 'Nainital Tour',
    location: 'Nainital',
    duration: '12 Days',
    originalPriceINR: 21250,
    priceINR: 25500,
    description: 'Nainital–Almora–Kausani–Munsiyari–Ranikhet–Chaukori–Patal Bhuvaneshwar from Howrah via Kathgodam. Covers Nainital lakes, Naina Devi, Kalamuni Top, Birthi Falls, Panchachuli, and Tribal Museum.'
  },
  {
    id: 49,
    title: 'Leh Ladakh Tour (16 Days)',
    location: 'Leh Ladakh',
    duration: '16 Days',
    originalPriceINR: 37150,
    priceINR: 44580,
    description: ''
  },
  {
    id: 50,
    title: 'Gangtok - Pelling - Darjeeling Tour',
    location: 'Sikkim',
    duration: '10 Days',
    originalPriceINR: 15999,
    priceINR: 19199,
    description: ''
  },
  {
    id: 51,
    title: 'Daringbadi Tour',
    location: 'Daringbadi, Odisha',
    duration: '6 Days',
    originalPriceINR: 8620,
    priceINR: 10344,
    description: ''
  },
  {
    id: 52,
    title: 'Vizag - Hyderabad Tour',
    location: 'Hyderabad',
    duration: '10 Days',
    originalPriceINR: 16999,
    priceINR: 20399,
    description: ''
  },
  {
    id: 53,
    title: 'Tripura Tour',
    location: 'Tripura',
    duration: '6 Days',
    originalPriceINR: 24799,
    priceINR: 29759,
    description: ''
  },
  {
    id: 54,
    title: 'Shimla - Manali - Kasauli Tour',
    location: 'Himachal Pradesh',
    duration: '10 Days',
    originalPriceINR: 14560,
    priceINR: 17472,
    description: ''
  },
  {
    id: 55,
    title: 'Offbeat Himachal Tour',
    location: 'Himachal Pradesh',
    duration: '10 Days',
    originalPriceINR: 19600,
    priceINR: 23520,
    description: ''
  },
  {
    id: 56,
    title: 'Nepal Tour (11 Days)',
    location: 'Nepal',
    duration: '11 Days',
    originalPriceINR: 21250,
    priceINR: 25500,
    description: 'Howrah to Raxaul by train; covers Chitwan National Park, Lumbini, Pokhara (Sarangkot sunrise), Manakamana Temple, Kathmandu, Bhaktapur, and Nagarkot. Includes sleeper train, deluxe stay, and all meals.'
  },
  {
    id: 57,
    title: 'Kashmir Tour (15 Days - Bose Tourism)',
    location: 'Jammu & Kashmir',
    duration: '15 Days',
    originalPriceINR: 22496,
    priceINR: 26995,
    description: ''
  },
  {
    id: 58,
    title: 'Kashmir Tour (13 Days)',
    location: 'Jammu & Kashmir',
    duration: '13 Days',
    originalPriceINR: 18999,
    priceINR: 22799,
    description: ''
  },
  {
    id: 59,
    title: 'Kashmir Tour (11 Days)',
    location: 'Jammu & Kashmir',
    duration: '11 Days',
    originalPriceINR: 16999,
    priceINR: 20399,
    description: ''
  },
  {
    id: 60,
    title: 'Adi Kailash, Om Parvat and Panchachuli Tour',
    location: 'Uttarakhand',
    duration: '6 Days',
    originalPriceINR: 25999,
    priceINR: 31199,
    description: 'Bareilly to Bareilly: Pithoragarh, Gunji Village, Adi Kailash & Om Parvat Darshan, and Darma Valley for Panchachuli. Includes transfers, stays, veg meals, and Inner Line Permit.'
  },
  {
    id: 61,
    title: 'Adi Kailash and Om Parvat Tour',
    location: 'Uttarakhand',
    duration: '5 Days',
    originalPriceINR: 22999,
    priceINR: 27599,
    description: 'Bareilly to Bareilly: Pithoragarh, Gunji Village, and Adi Kailash & Om Parvat Darshan. Includes transfers, stays, veg meals, and Inner Line Permit.'
  },
  {
    id: 62,
    title: 'Purulia Tour',
    location: 'Purulia',
    duration: '3 Days',
    originalPriceINR: 4599,
    priceINR: 5519,
    description: '2N/3D (min 6 persons): Murguma Lake, Suicide Point, Hati Pahar, Chemtaburu, Moravasa Lake, Gojaburu, Machhkanda & Pitidiri Falls, Marble Lake, Bamni & Turga Falls, Charida Mukhos, Lower/Upper Dam. Includes transport, all meals, and standard stay.'
  },
  {
    id: 63,
    title: 'Sundarban Tour',
    location: 'Sundarban',
    duration: '3 Days',
    originalPriceINR: 4000,
    priceINR: 4800,
    description: 'Howrah to Gadkhali Launch Ghat; 3 days of boat cruises, Sundarban sightseeing, hotel stay, all meals, and return bus to Howrah.'
  },
  {
    id: 64,
    title: 'Gujarat Tour',
    location: 'Gujarat',
    duration: '15 Days',
    originalPriceINR: 30500,
    priceINR: 36600,
    description: 'Shalimar to Bhuj by train; covers Bhuj, Dwarka, Bet Dwarka, Porbandar, Somnath, Diu, Gir Forest, Ahmedabad, and Statue of Unity, returning to Kolkata by train.'
  },
  {
    id: 65,
    title: 'Agra - Mathura - Vrindavan Tour',
    location: 'Uttar Pradesh',
    duration: '7 Days',
    originalPriceINR: 10500,
    priceINR: 12600,
    description: 'Howrah to Agra by train; covers Agra Fort, Moti Masjid, Taj Mahal, Baby Taj, Mehtab Bagh, Fatehpur Sikri, Mathura (Krishna Janmabhoomi, Dwarkadhish, Vishram Ghat), and Vrindavan (Banke Bihari, ISKCON, Prem Mandir).'
  },
  {
    id: 66,
    title: 'Kashmir Tour (15 Days)',
    location: 'Jammu & Kashmir',
    duration: '15 Days',
    originalPriceINR: 27500,
    priceINR: 33000,
    description: 'Train from Howrah/Kolkata to Jammu/Udhampur; covers Pahalgam (Aru/Betaab Valley, Chandanwari), Srinagar, Gulmarg, Sonamarg, Yousmarg/Doodhpathri, Dal Lake Shikara, Mughal Gardens, and Katra/Vaishno Devi.'
  },
  {
    id: 67,
    title: 'Lava & Rishop Tour',
    location: 'Lava - Rishop',
    duration: '6 Days',
    originalPriceINR: 10400,
    priceINR: 12480,
    description: 'Train from Sealdah to New Mal Jn; covers Lava Monastery, Lava Bazar, Changey Falls, Kolakham, and Rishop nightstay before returning to Sealdah.'
  }
]);

function parseDurationDays(durationStr) {
  const m = String(durationStr || '').match(/(\d+)\s*day/i) || String(durationStr || '').match(/(\d+)/);
  const days = m ? Math.max(1, parseInt(m[1], 10)) : 5;
  return days;
}

function calculateDiscountPercent(originalPriceINR, sellingPriceINR) {
  const orig = Number(originalPriceINR || 0);
  const sell = Number(sellingPriceINR || 0);
  if (Number.isFinite(orig) && Number.isFinite(sell) && orig > 0 && sell > 0 && orig > sell) {
    return Math.max(0, Math.min(95, Math.round(((orig - sell) / orig) * 100)));
  }
  return 0;
}

function extractVerifiedItinerary(description) {
  const clean = String(description || '').trim();
  if (!clean) return [];
  // Only split explicit "Day N ..." itinerary segments present in the source description
  if (!/\bDay\s*\d+/i.test(clean)) return [];
  return clean
    .split(/(?=\bDay\s*\d+)/i)
    .map(part => part.replace(/^[^A-Za-z0-9]+/, '').replace(/[;.\s]+$/, '').trim())
    .filter(part => /^Day\s*\d+/i.test(part));
}

function extractVerifiedFacilities(description) {
  const clean = String(description || '').toLowerCase();
  if (!clean) return [];
  const rules = [
    ['wifi', 'Wi-Fi'],
    ['mountain bike', 'Mountain Bike'],
    ['sleeper train', 'Sleeper Train'],
    ['3-star hotel', '3-Star Hotel'],
    ['deluxe hotel', 'Deluxe Hotels'],
    ['deluxe stay', 'Deluxe Stay'],
    ['homestay', 'Homestay Accommodation'],
    ['pool', 'Swimming Pool'],
    ['tempo traveller', 'Tempo Traveller'],
    ['bolero/sumo', 'Bolero / Sumo Transfers'],
    ['first aid', 'First Aid'],
    ['local guides', 'Local Guides'],
    ['inner line permit', 'Inner Line Permit'],
    ['bengali meals', 'Bengali Meals Daily'],
    ['veg+egg meals', 'Veg + Egg Meals'],
    ['veg meals', 'Vegetarian Meals'],
    ['all meals', 'All Meals Included'],
    ['lodging', 'Lodging'],
    ['meals', 'Meals'],
    ['transfers', 'Transfers Included'],
    ['pickup/drop', 'Pickup & Drop']
  ];
  const found = [];
  const seen = new Set();
  for (const [needle, label] of rules) {
    if (clean.includes(needle) && !seen.has(label.toLowerCase())) {
      // Avoid generic 'Meals' if a specific meal facility already matched
      if (label === 'Meals' && found.some(x => x.toLowerCase().includes('meal'))) continue;
      seen.add(label.toLowerCase());
      found.push(label);
    }
  }
  return found;
}

function resolvePackageImage(location, title, id = '') {
  if (id && PACKAGE_COVER_MAP[id]) {
    return PACKAGE_COVER_MAP[id];
  }
  const hay = `${location || ''} ${title || ''}`.toLowerCase();
  if (hay.includes('kashmir') || hay.includes('leh') || hay.includes('ladakh') || hay.includes('vaishno') || hay.includes('pahalgam')) {
    return '/images/circuit-kashmir.jpg';
  }
  if (hay.includes('goa') || hay.includes('vietnam') || hay.includes('phuket') || hay.includes('bali') || hay.includes('sri lanka') || hay.includes('sundarban') || hay.includes('andaman')) {
    return '/images/circuit-goa.jpg';
  }
  if (hay.includes('rajasthan') || hay.includes('jaipur') || hay.includes('varanasi') || hay.includes('agra') || hay.includes('gujarat') || hay.includes('dubai') || hay.includes('singapore') || hay.includes('bangkok') || hay.includes('malaysia') || hay.includes('hyderabad')) {
    return '/images/hero-jaipur-palace.jpg';
  }
  if (hay.includes('purulia') || hay.includes('kerala') || hay.includes('jhargram') || hay.includes('keonjhar') || hay.includes('daringbadi') || hay.includes('guwahati') || hay.includes('tripura') || hay.includes('arunachal') || hay.includes('lava')) {
    return '/images/circuit-kerala.jpg';
  }
  if (hay.includes('himachal') || hay.includes('manali') || hay.includes('shimla') || hay.includes('spiti') || hay.includes('uttarakhand') || hay.includes('nepal') || hay.includes('darjeeling') || hay.includes('sikkim') || hay.includes('sandakphu') || hay.includes('nainital') || hay.includes('trek') || hay.includes('kailash') || hay.includes('dham')) {
    return '/images/hero-himalaya.jpg';
  }
  return '/images/circuit-golden-triangle.jpg';
}

function inferCategory(location, title) {
  const hay = `${location || ''} ${title || ''}`.toLowerCase();
  if (hay.includes('trek')) return 'Trekking';
  if (hay.includes('yatra') || hay.includes('dham') || hay.includes('kailash') || hay.includes('varanasi')) return 'Pilgrimage';
  if (hay.includes('vietnam') || hay.includes('singapore') || hay.includes('sri lanka') || hay.includes('malaysia') || hay.includes('bangkok') || hay.includes('phuket') || hay.includes('dubai') || hay.includes('bali') || hay.includes('nepal')) return 'International';
  if (hay.includes('goa') || hay.includes('sundarban')) return 'Coastal & Eco';
  if (hay.includes('kashmir') || hay.includes('himachal') || hay.includes('darjeeling') || hay.includes('sikkim') || hay.includes('ladakh') || hay.includes('spiti') || hay.includes('nainital') || hay.includes('arunachal') || hay.includes('sandakphu')) return 'Himalayan';
  return 'Tour Circuit';
}

function toCanonicalTourPackage(raw) {
  const numId = Number(raw.id);
  const stableId = `tour_pkg_${String(numId).padStart(2, '0')}`;
  const days = parseDurationDays(raw.duration);
  const nights = Math.max(1, days - 1);
  const originalPriceINR = Number(raw.originalPriceINR);
  const priceINR = Number(raw.priceINR);
  const discountPercent = calculateDiscountPercent(originalPriceINR, priceINR);
  const description = String(raw.description || '').trim();
  const itinerary = extractVerifiedItinerary(description);
  const verifiedFacilities = extractVerifiedFacilities(description);
  const category = inferCategory(raw.location, raw.title);
  const imageUrl = resolvePackageImage(raw.location, raw.title, stableId);

  return {
    id: stableId,
    sourcePackageId: numId,
    title: String(raw.title).trim(),
    destination: String(raw.location).trim(),
    duration: String(raw.duration).trim(),
    days,
    nights,
    originalPriceINR,
    priceINR,
    discountPercent,
    description,
    itinerary,
    verifiedFacilities,
    category,
    imageUrl,
    isFeatured: numId <= 8 ? 1 : 0,
    isActive: 1,
    displayOrder: 10 + numId
  };
}

function isTrekPackageRow(row = {}) {
  const cat = String(row.category || '').trim().toLowerCase();
  if (cat === 'trekking' || cat === 'trek') return true;
  const overview = String(row.overview || row.description || '').toLowerCase();
  if (overview.includes('non-trek')) return false;
  const title = String(row.title || '').trim().toLowerCase();
  return /\btrek\b|\btrekkings?\b/.test(title);
}

const INTERNATIONAL_DEST_REGEX = /\b(nepal|kathmandu|pokhara|vietnam|hanoi|phu\s*quoc|ho\s*chi\s*minh|da\s*nang|singapore|sri\s*lanka|colombo|kandy|malaysia|kuala\s*lumpur|langkawi|thailand|bangkok|pattaya|phuket|krabi|dubai|uae|abu\s*dhabi|bali|indonesia|maldives|mauritius|bhutan|paro|thimphu|europe|switzerland|paris|london|italy|rome|japan|tokyo|south\s*korea|seoul|kazakhstan|almaty|azerbaijan|baku|tbilisi|oman|muscat|turkey|istanbul|egypt|cairo|australia|new\s*zealand|international|overseas|abroad)\b/i;

function isInternationalPackageRow(row = {}) {
  const cat = String(row.category || '').trim().toLowerCase();
  if (cat === 'international' || cat.includes('international')) return true;
  const hay = `${row.destination || ''} ${row.title || ''}`;
  return INTERNATIONAL_DEST_REGEX.test(hay);
}

const CANONICAL_TOUR_PACKAGES = Object.freeze(RAW_TOUR_PACKAGES.map(toCanonicalTourPackage));

module.exports = {
  RAW_TOUR_PACKAGES,
  CANONICAL_TOUR_PACKAGES,
  PACKAGE_COVER_MAP,
  parseDurationDays,
  calculateDiscountPercent,
  extractVerifiedItinerary,
  extractVerifiedFacilities,
  resolvePackageImage,
  isTrekPackageRow,
  isInternationalPackageRow,
  toCanonicalTourPackage
};
