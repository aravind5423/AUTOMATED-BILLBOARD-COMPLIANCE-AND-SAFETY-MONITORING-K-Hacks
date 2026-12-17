# Data sources

`chennai_wards.json` holds the 200 wards and 15 zones of the Greater Chennai Corporation.

* From [Chennai wards by DataMeet](https://github.com/datameet/Municipal_Spatial_Data/tree/master/Chennai),
  who received it from Transparent Chennai.
* Licence: [CC BY SA 2.5 India](http://creativecommons.org/licenses/by-sa/2.5/in/). This file is
  shared under the same licence.
* Changes: coordinates rounded to about 1 m, zone names and codes tidied, and the St Thomas Mount
  cantonment removed because the corporation does not run it.

`streets/` holds the surroundings of each sample board, up to 170 m away.

* Outlines, roads, bridges, trees and bus stops are from
  [OpenStreetMap](https://www.openstreetmap.org/copyright), taken on 17 December 2026. Copyright
  OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/). These files are
  shared under the same licence.
* Building heights are from Google's
  [Open Buildings 2.5D Temporal](https://sites.research.google/gr/open-buildings/temporal) for
  June 2023, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Each height is the average of
  the middle and upper quarter readings inside the outline. `from` says where a height came from:
  `satellite`, `map`, `floors` or `guess`.

`tiles/` holds the background map for zoom 9 to 11 from [OpenFreeMap](https://openfreemap.org), using
the [OpenMapTiles](https://www.openmaptiles.org/) layout and OpenStreetMap data (ODbL). Layers we do
not draw were removed.

`zone_climate.json` holds the strongest wind and heaviest rain of each zone.

* From the [Open Meteo historical weather API](https://open-meteo.com/en/docs/historical-weather-api),
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), read on 17 December 2026. Zones use the
  9 km ECMWF IFS data for 2017 to 2025. The city figures use ERA5 for 1995 to 2025.
* Changes: reduced to yearly peaks and records. `from` is the main wind direction of that whole day, not
  of the single strongest gust. `square` names the weather square, which neighbouring zones can share.
* Each zone is read at its centre. Alandur's centre is army land, so a place beside it is used.

The two sample requests have their own files in `streets/`. Buildings there take their satellite height
from the neighbouring sample board's file where both show the same building.

## greenery

Checks of the 18 sample boards from real Sentinel 2 images, 2018 to 2026, read on 17 Dec 2026 from
[Microsoft's Planetary Computer](https://planetarycomputer.microsoft.com/dataset/sentinel-2-l2a).
Contains modified Copernicus Sentinel data 2018 to 2026. Free and open under the
[Copernicus Sentinel terms](https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice).
One exception is worked out by hand: the end date for KOD 0057 comes from an extra image of 10 January 2023.
