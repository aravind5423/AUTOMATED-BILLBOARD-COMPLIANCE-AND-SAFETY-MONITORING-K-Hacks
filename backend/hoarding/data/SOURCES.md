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
