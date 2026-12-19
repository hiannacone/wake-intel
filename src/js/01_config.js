/* ============ Constants ============ */
const PARCEL_URL = "https://maps.wake.gov/arcgis/rest/services/Property/Parcels/MapServer/0/query";
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];   // main, then mirror
const OUT_FIELDS = "REID,PIN_NUM,OWNER,ADDR1,ADDR2,ADDR3,SITE_ADDRESS,CITY_DECODE,ZIPNUM,DEED_ACRES,CALC_AREA,TYPE_USE_DECODE,LAND_CLASS_DECODE,BILLING_CLASS_DECODE,BLDG_VAL,LAND_VAL,TOTAL_VALUE_ASSD,YEAR_BUILT,TOTSALPRICE,SALE_DATE,DEED_DATE,HEATEDAREA,PROPDESC,PLANNING_JURISDICTION";
const MIN_PARCEL_ZOOM = 15;
const PAGE_SIZE = 1000, MAX_FEATURES = 6000, COUNTY_CAP = 12000;
const PAGE_LIMIT = 12;   // max pages per overlay layer per view (2,000 records each)
const GEOM_OFFSET = 0.00005;   // ~5 m polygon generalization: big speed win, visually lossless at parcel scale
const PARALLEL = 5;            // concurrent requests to the county server
