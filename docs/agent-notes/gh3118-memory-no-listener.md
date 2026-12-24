# GH-3118: `perf:memory` measures its own network listener

24 Dec 2026, 03:40 to 04:15. dev a4dc6e879, main b7fabd9b9 (v0.139.0). One run per row. M3 Pro, ANGLE/Metal, headless shell 159.0.8154.6
(Playwright 1.65.2), production build through `vite preview`, 1400x900 @1x, music off, the machine otherwise quiet, no page errors.

**What was found.** With Playwright the browser process grows about 110 MiB a mission on dev and 33 on main. Without the Network domain it does
not grow on dev, nor on dev with main's `sw.js`. Switching the domain on in the same driver brings the climb back. So the growth is the
instrument's: Playwright enables Network on every page and worker, and Chromium keeps what they load.

**Not shown:** main's own build without a listener (only its `sw.js` inside dev's build); any platform but macOS; which of the two targets
(page or service worker) holds the bytes, since the control turns both on.

**The walk.** `memory.ts` as it is: menu, board, menu, then qarn_hadid_3, umm_zeitoun_4, khan_rafid_3 repeated to ten missions in one page, 120 s
of sim time each, back to the menu after each; then 60 s idle. Every reading follows two forced collections. The numbers are each process's
footprint (`footprint --noCategories -f bytes -p <pid>`), MiB, at the menu. Rows without "private-window" use a fresh profile on disk.

## Browser process

| run | start | after board | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 60 s idle |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| dev, no listener | 21 | 22 | 28 | 28 | 28 | 27 | 26 | 29 | 30 | 28 | 31 | 30 | 26 |
| dev with main's sw.js, no listener | 21 | 24 | 25 | 25 | 25 | 23 | 25 | 24 | 25 | 24 | 26 | 25 | 23 |
| CONTROL: dev, same driver, Network on (page + worker) | 44 | 90 | 175 | 278 | 372 | 467 | 579 | 702 | 809 | 915 | 1032 | 1141 | 1135 |
| dev, Playwright | 48 | 91 | 182 | 291 | 393 | 492 | 600 | 725 | 831 | 943 | 1063 | 1171 | 1166 |
| dev with main's sw.js, Playwright | 33 | 50 | 92 | 131 | 175 | 193 | 228 | 265 | 304 | 341 | 373 | 412 | 407 |
| main, Playwright | 33 | 50 | 93 | 135 | 171 | 192 | 227 | 266 | 297 | 332 | 370 | 400 | 400 |
| dev, Playwright, service worker blocked | 30 | 46 | 82 | 122 | 162 | 181 | 218 | 256 | 288 | 325 | 357 | 389 | 389 |
| dev, Playwright, private-window profile | 67 | 118 | 234 | 343 | 462 | 571 | 672 | 789 | 897 | 1005 | 1130 | 1239 | 1234 |
| main, Playwright, private-window profile | 51 | 69 | 145 | 195 | 249 | 289 | 304 | 336 | 370 | 406 | 444 | 483 | 478 |

## Page (renderer) process

| run | start | after board | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 60 s idle |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| dev, no listener | 223 | 253 | 345 | 284 | 285 | 268 | 263 | 254 | 246 | 257 | 257 | 249 | 212 |
| dev with main's sw.js, no listener | 235 | 306 | 299 | 300 | 305 | 247 | 249 | 281 | 238 | 249 | 244 | 247 | 208 |
| CONTROL: dev, same driver, Network on (page + worker) | 298 | 379 | 615 | 578 | 608 | 551 | 562 | 553 | 553 | 545 | 568 | 563 | 531 |
| dev, Playwright | 311 | 395 | 635 | 599 | 625 | 571 | 564 | 588 | 575 | 578 | 570 | 574 | 546 |
| dev with main's sw.js, Playwright | 344 | 424 | 704 | 750 | 752 | 662 | 674 | 696 | 702 | 658 | 659 | 698 | 628 |
| main, Playwright | 343 | 424 | 708 | 724 | 727 | 666 | 658 | 716 | 701 | 663 | 691 | 685 | 632 |
| dev, Playwright, service worker blocked | 250 | 325 | 476 | 501 | 504 | 456 | 452 | 459 | 457 | 451 | 448 | 459 | 420 |
| dev, Playwright, private-window profile | 295 | 366 | 592 | 563 | 605 | 606 | 566 | 570 | 565 | 580 | 578 | 567 | 538 |
| main, Playwright, private-window profile | 335 | 421 | 693 | 728 | 710 | 728 | 683 | 669 | 653 | 687 | 682 | 691 | 624 |

## GPU process

| run | start | after board | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 60 s idle |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| dev, no listener | 702 | 744 | 815 | 814 | 855 | 873 | 838 | 850 | 849 | 845 | 862 | 858 | 770 |
| dev with main's sw.js, no listener | 696 | 734 | 834 | 819 | 843 | 864 | 841 | 891 | 895 | 884 | 896 | 895 | 795 |
| CONTROL: dev, same driver, Network on (page + worker) | 695 | 728 | 812 | 831 | 848 | 849 | 842 | 856 | 854 | 862 | 863 | 842 | 760 |
| dev, Playwright | 697 | 740 | 827 | 830 | 862 | 847 | 834 | 870 | 867 | 865 | 879 | 863 | 772 |
| dev with main's sw.js, Playwright | 682 | 724 | 814 | 831 | 885 | 885 | 861 | 904 | 905 | 899 | 912 | 915 | 808 |
| main, Playwright | 691 | 724 | 814 | 831 | 859 | 869 | 851 | 871 | 864 | 861 | 883 | 867 | 772 |
| dev, Playwright, service worker blocked | 691 | 726 | 820 | 857 | 873 | 881 | 857 | 873 | 871 | 872 | 879 | 877 | 782 |
| dev, Playwright, private-window profile | 671 | 704 | 788 | 827 | 863 | 870 | 843 | 863 | 862 | 824 | 874 | 873 | 776 |
| main, Playwright, private-window profile | 693 | 727 | 824 | 834 | 863 | 881 | 857 | 875 | 879 | 871 | 885 | 881 | 788 |

## All processes

| run | start | after board | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 60 s idle |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| dev, no listener | 965 | 1039 | 1206 | 1146 | 1188 | 1186 | 1145 | 1151 | 1143 | 1148 | 1169 | 1154 | 1026 |
| dev with main's sw.js, no listener | 971 | 1083 | 1178 | 1164 | 1194 | 1153 | 1134 | 1215 | 1176 | 1176 | 1184 | 1185 | 1045 |
| CONTROL: dev, same driver, Network on (page + worker) | 1055 | 1216 | 1621 | 1707 | 1849 | 1886 | 2001 | 2129 | 2236 | 2341 | 2482 | 2564 | 2444 |
| dev, Playwright | 1073 | 1245 | 1664 | 1741 | 1901 | 1929 | 2016 | 2202 | 2291 | 2404 | 2531 | 2627 | 2503 |
| dev with main's sw.js, Playwright | 1078 | 1218 | 1630 | 1732 | 1833 | 1759 | 1782 | 1883 | 1930 | 1917 | 1963 | 2044 | 1861 |
| main, Playwright | 1085 | 1216 | 1635 | 1710 | 1777 | 1746 | 1755 | 1872 | 1881 | 1874 | 1963 | 1971 | 1822 |
| dev, Playwright, service worker blocked | 990 | 1116 | 1399 | 1500 | 1560 | 1538 | 1545 | 1606 | 1635 | 1667 | 1703 | 1744 | 1610 |
| dev, Playwright, private-window profile | 1070 | 1228 | 1684 | 1807 | 2001 | 2113 | 2147 | 2287 | 2394 | 2478 | 2648 | 2745 | 2614 |
| main, Playwright, private-window profile | 1123 | 1264 | 1737 | 1831 | 1894 | 1965 | 1912 | 1944 | 1970 | 2031 | 2076 | 2124 | 1959 |

## All processes, inside each mission

| run | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|
| dev, no listener | 2126 | 2176 | 2148 | 2122 | 2113 | 2093 | 2084 | 2153 | 2087 | 2095 |
| dev with main's sw.js, no listener | 2131 | 2169 | 2179 | 2116 | 2149 | 2134 | 2167 | 2251 | 2191 | 2163 |
| CONTROL: dev, same driver, Network on (page + worker) | 2446 | 2688 | 2772 | 2826 | 2959 | 3027 | 3123 | 3325 | 3377 | 3474 |
| dev, Playwright | 2502 | 2740 | 2869 | 2944 | 3022 | 3141 | 3189 | 3395 | 3511 | 3566 |
| dev with main's sw.js, Playwright | 2488 | 2743 | 2829 | 2844 | 2857 | 2849 | 2897 | 2980 | 3015 | 2954 |
| main, Playwright | 2491 | 2746 | 2753 | 2821 | 2838 | 2842 | 2826 | 2967 | 3001 | 2964 |
| dev, Playwright, service worker blocked | 2276 | 2550 | 2535 | 2569 | 2569 | 2591 | 2570 | 2699 | 2711 | 2700 |
| dev, Playwright, private-window profile | 2530 | 2844 | 2996 | 3029 | 3150 | 3232 | 3353 | 3463 | 3575 | 3676 |
| main, Playwright, private-window profile | 2585 | 2852 | 2893 | 2925 | 2968 | 2893 | 2970 | 3015 | 3107 | 3099 |

## For the repair

- The driver is `tools/src/perf/scratch-memory-no-listener.ts`; `gh3118-memory-walk.patch` is the scratch change to `memory.ts` that used it
  (`RAW=1`, `DISK=<folder>` for the profile, `NETON=1` for the control, `IDLE_MS`). The patch imports it as `./zz-raw`. Neither is meant to ship as it is.
- The control is the falsification to keep: with `net: true` the browser process must climb, or the walk cannot see the fault.
- The process ceilings in `memory-budgets.ts` were measured with the listener on. After khan_rafid_3 the menu reads 1188 MiB without it (limit 1743),
  and the mission 2148 (limit 2880).
