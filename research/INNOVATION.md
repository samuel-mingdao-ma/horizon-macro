# Alarm Lab: a testable improvement that did not cure the failure

Initial publication, **November 2026 forecast issue**. Exact research-build and receipt-capture timestamps are recorded in the downloadable artifacts. The original model's 2023 false alarm motivates a specific question: **Does credit or labor confirmation improve a yield-curve warning, and what does waiting for confirmation cost?** The project contribution is an inspectable workflow—conditional modelling, failure replay, decision costs, and frozen future forecasts. It does not claim a new statistical method or an established trading advantage.

## Decision brief: state a view and define what would change it

The [Decision brief](https://horizon-macro-observatory.samel23.chatgpt.site/#brief) connects the current signal reading to explicit monitoring conditions. Its reverse-trigger tool fixes the curve and labor inputs, chooses an illustrative alarm level, and solves the fitted model for the required credit value. This makes a conditional view inspectable without claiming that the model is well calibrated.

For raw coefficients, let curve slope be `s`, labor gap `l`, credit index `c`, intercept `b`, and coefficients `a_s`, `a_l`, `a_c`, `a_i`. At fixed `s` and `l`:

```text
k(s) = a_c + a_i × max(−s, 0)
c* = [log(p*/(1−p*)) − b − a_s×s − a_l×l] / k(s)
```

For the original model, `a_i = 0`. If `k(s) > 0`, crossing the probability alarm requires credit at or above `c*`; if negative, the inequality reverses. If the credit effect is zero, changing credit cannot produce a unique finite crossing. Solvers verify parameter consistency and recompute the interaction when inputs change.

At the initial inputs of slope **1.05 pp**, labor gap **0.00 pp**, and credit **−0.03475**, a **30%** threshold gives original `c* = 0.38550`, a **+0.42025 index** shift; the candidate gives `0.36063`, a **+0.39538 index** shift. These units are index units, not basis points. They are **model crossings, not causal tipping points, confidence intervals, or probabilities that credit will reach that value**. Input-support counts use only the curve–credit plane and ignore labor distance.

Three triggers remain distinct: credit above zero or labor gap at least 0.50 pp activates the exploratory confirmation rule; the reverse solver crosses a selected fitted probability; and a mature future outcome changes the prospective score. One does not establish the others.

The [downloadable HTML memo](https://horizon-macro-observatory.samel23.chatgpt.site/api/brief), served by `GET /api/brief`, records the retrieved snapshot's dates, current view, caveats, and separate rate exposure. It can be read or printed independently of the website. It is a dated current memo, not a frozen ledger receipt or a record of every client-side slider choice.

### Course concepts: recession exposure and duration exposure are separate

The memo applies cash-flow discounting to an illustrative **$1m, ten-year, semiannual coupon bond**, with its fixed coupon set at the baseline ten-year yield. Exact instantaneous repricing under ±100 bp parallel yield shifts shows rate sensitivity. The scenario lab also compares duration/convexity approximations and DV01.

The macro model does not determine a future yield move, and its credit-conditions index is not a traded bond spread. The bond examples hold cash flows fixed and exclude elapsed time, carry, roll-down, funding, default, taxes, and transaction costs. Their price changes are conditional rate-risk calculations, not expected investment returns.

## The experiment

The original L2 logistic model uses the curve slope, Chicago Fed credit conditions, and unemployment momentum. The challenger adds one fixed interaction:

`interaction = max(−curve slope, 0) × credit conditions`

The same two-month feature lag, training-only scaling, fixed L2 penalty of 1, annual expanding refits, and thirteen-month eligibility boundary apply to both models. The comparison uses identical mature forecast rows. The target remains **at least one NBER recession month in the following twelve months**, including continuations; it is not recession onset alone.

Negative credit values retain their sign. The interaction coefficient is estimated freely; its final raw coefficient is approximately **−0.5831**. The implementation does not impose a story in which loose credit always dampens an inversion signal. The conditional surface is model geometry, not a causal economic experiment. Its nearby-training counts use distance in the standardized curve–credit plane, within radius 0.35, and ignore labor distance. Sparse input support is a reason for caution, not a confidence interval.

**Selection disclosure:** the interaction, confirmation gate, 50/50 blend, and case windows were developed after examining historical results. Their chronological replay uses correctly sequenced training rows, but the research ideas themselves were not selected before seeing the evaluation sample. They are **post-hoc exploratory hypotheses**, not independent holdout discoveries.

## What the historical comparison actually shows

### Two changes to the next-year forecast

The November 2026 trials test two explanations for persistent overprediction. The **rate-path model** adds changes in interest rates to the existing levels. A widening term spread during rate cuts can carry a different economic interpretation from the same spread during tightening. A Federal Reserve study discusses this ambiguity during 2008. HORIZON uses six-month changes in the ten-year minus three-month spread and twelve-month changes in the effective federal funds rate as its own test of the hypothesis. Both changes use exact observation-month endpoints lagged two months from the forecast issue. [Federal Reserve analysis of the yield curve and recessions](https://www.federalreserve.gov/econres/notes/feds-notes/predicting-recession-probabilities-using-the-slope-of-the-yield-curve-20180301.html)

The five-input logistic uses the original training-only standardization and L2 penalty of one. Its trial probability is the average of that fitted probability and its training prevalence. Comparing the unblended five-input and three-input models on the same training rows isolates the effect of the extra signals. The second hypothesis was specified after evaluating the rate-path trial. It leaves the original model intact and replaces the long historical prevalence in its 50/50 blend with the mean of completed binary targets over a fixed 180-calendar-month issue window. A window ending at the training cutoff requires at least 120 usable rows and 15 years of history. Because each target covers a year, this prevalence differs from the proportion of months spent in recession.

Both trials use an expanding January refit for the historical replay. The last eligible training issue is thirteen months before refitting. The current issue uses a monthly fit and is separately dated. The primary comparison is mean squared probability error (Brier), with log loss and AUC as supporting measures. We compare on identical mature dates over the full replay and since January 2016. The screen calls for lower Brier than the existing 50/50 blend and expanding base in both periods. The recent-frequency control also measures whether the model adds information beyond that frequency alone. The feature lags, blending weights and 15-year length were fixed before evaluating their respective trial. The hypotheses were informed by earlier historical findings. None of these periods provides an untouched prospective test.

In the first replay neither candidate cleared the full screen. Omitting each complete 24-month block and rescoring the remaining fixed predictions shows whether the difference from the incumbent changes sign with the evaluation period. This sensitivity check keeps training fixed and yields no confidence interval. The economic series are revised and the recession dates are retrospective. The prospective ledger begins at actual capture time and allows future observations to be checked independently of this replay. [Open the forecast trial](https://horizon-macro-observatory.samel23.chatgpt.site/#forecast)

### Learning a blend weight from completed forecast windows

For each January, take the original annual-replay probability `p`, its expanding base rate `b` and the binary twelve-month outcome `y` for each eligible earlier issue. Fit `w` to minimize the sum of squared errors for `q = b + w × (p − b)`. The solution is `sum((p − b) × (y − b)) / sum((p − b)²)` clipped to [0, 1]. Identical model and base predictions leave the weight unidentified, in which case the code uses the base rate. Each weight applies to its entire evaluation year within that research vintage.

An issue qualifies for training only when its twelve-month window ends strictly before the January fit and all three values are present. January 1996 was the first fit with 60 eligible months. The January 2026 fit used 420 issues through December 2024 and assigned 46.97% to the original model. Applying that weight to the November 2026 production estimate and base rate gives 22.13%. This illustration uses the current model inputs. Historical evaluation uses the original annual replay. The frozen prospective ledger continues to track its registered fixed 50/50 comparator.

The four methods share a 358-month evaluation sample. Brier scores are 0.19237 (original), 0.17091 (annually fitted), 0.15578 (expanding base) and 0.14855 (fixed 50/50). In 2023 the annual rule still placed 75.26% weight on the original. Across twelve forecast windows that all ultimately contained no recession, the original averaged 91.13%, and the fitted blend averaged 74.71%. Both proposed blends are exploratory. Calendar eligibility removes overlapping training targets from the test boundary. Input revisions and the lag between a turning point and its announcement still limit real-time interpretation. [NBER announcement dates and dating procedure](https://www.nber.org/research/business-cycle-dating/business-cycle-dating-procedure-frequently-asked-questions)

### Original model and interaction candidate over the full historical replay

Same 430 mature monthly issues, January 1990–October 2025; 75 positive forward windows, four independent downturns. Lower Brier and log loss are better; higher AUC is better.

| Comparator | AUC | Brier | Log loss |
| --- | ---: | ---: | ---: |
| Original three-signal model | 0.78216 | 0.17045 | 0.56967 |
| Curve-only model | 0.70971 | 0.17943 | 0.55086 |
| Interaction challenger | 0.78475 | 0.16889 | 0.55942 |
| Expanding historical base rate | 0.36175 | 0.16057 | 0.50590 |
| Exploratory equal-weight original/base-rate blend | 0.76650 | 0.14047 | 0.44630 |

The interaction makes a small historical improvement over the original model. **It still loses to the base rate on probability error.** The blend has better historical Brier and log loss but was proposed after observing overconfidence; it needs an untouched or prospective test. AUC measures ranking and is not classification accuracy.

### Expansion-issued audit: the ranking advantage reverses

The [Model & evidence view](https://horizon-macro-observatory.samel23.chatgpt.site/#model) compares all mature issues with the subset whose issue-month USREC is zero. The latter contains **394 issues and 43 positive forward windows**, versus **430 issues and 75 positive windows** overall; 36 recession-issued rows are excluded. The existing fitted forecasts are reused. This is not a newly trained onset model.

| Comparator | Expansion-issued AUC | Expansion-issued Brier |
| --- | ---: | ---: |
| Original | 0.86524 | 0.14599 |
| Curve only | 0.88054 | 0.14297 |
| Interaction candidate | 0.86524 | 0.14463 |
| Historical base rate | 0.33446 | 0.13169 |
| Exploratory blend | 0.86497 | 0.11252 |

The original model leads curve-only AUC in the all-issue sample, but **curve only ranks better in the expansion-issued sample**. An accuracy claim therefore needs a precise evaluation question and cohort. This restriction uses retrospectively known USREC status and revised history, not information reconstructed as available in real time. It cannot be treated as an operational filter or an untouched selection procedure. AUC and Brier do not change when the alarm threshold changes; threshold-specific warning counts do.

At the illustrative **30%** threshold, the episode audit uses only expansion-issued forecasts strictly within the twelve calendar months before the first USREC = 1 month:

| First USREC = 1 month | Available prior months | First original alarm / lead | First curve alarm / lead | First candidate alarm / lead |
| --- | ---: | --- | --- | --- |
| Aug 1990 | 7/12, partial | Jan 1990 / 7 months | Jan 1990 / 7 months | Jan 1990 / 7 months |
| Apr 2001 | 12/12, complete | May 2000 / 11 months | Apr 2000 / 12 months | May 2000 / 11 months |
| Jan 2008 | 12/12, complete | Jan 2007 / 12 months | Jan 2007 / 12 months | Jan 2007 / 12 months |
| Mar 2020 | 12/12, complete | Mar 2019 / 12 months | Mar 2019 / 12 months | Mar 2019 / 12 months |

The 1990 episode is excluded from complete-window denominators. Each of these three rules has an alarm in **three of three complete windows** at this threshold; the sample does not support a claim of four fully observed successful tests. First USREC = 1 follows the NBER peak month under FRED's convention. Repeated alerts within one downturn do not become independent successful episodes.

### The failure survives

In July 2023, the original model assigned **96.675%** to a recession-positive August 2023–July 2024 window. The interaction challenger assigned **95.840%**. The currently published target is zero. Adding the interaction did not resolve that false alarm.

The supplementary confirmation policy is:

`curve probability ≥ threshold AND (credit > 0 OR labor gap ≥ 0.50 pp)`

It is an alarm rule, not a new probability estimate. At the fixed **30% case-study threshold**:

| Case window | Curve alarms | Withheld by confirmation | Withheld false alarms | Withheld recession-positive windows |
| --- | ---: | ---: | ---: | ---: |
| Financial crisis: Jan 2006–Dec 2009 | 26 | 20 | 12 | 8 |
| Pandemic: Jan 2019–Dec 2021 | 27 | 10 | 1 | 9 |
| Inversion without recession: Jan 2022–Dec 2024 | 28 | 5 | 5 | 0 |

Confirmation removes only five of the 28 curve alarms in the 2022–2024 case. It also withholds eight recession-positive warnings in the financial-crisis case and nine in the pandemic case. The tradeoff matters more than describing the policy as a filter that removes false alarms.

## Decision costs: specify the preference before judging a rule

Let one false alarm cost 1 unit and one missed recession-positive window cost `r` units. For a calibrated binary forecast, the implied alarm threshold is `1 / (1 + r)`. The lab lets the visitor inspect this assumption; it does not claim the fitted models are well calibrated.

At the default **r = 3**, threshold **25%**, all 430 mature rows produce:

| Rule | Alert months | False alarms | Missed windows | Total penalty | Penalty per month |
| --- | ---: | ---: | ---: | ---: | ---: |
| Curve only | 209 | 152 | 18 | 206 | 0.47907 |
| Original model | 180 | 119 | 14 | 161 | 0.37442 |
| Interaction challenger | 180 | 118 | 13 | 157 | 0.36512 |
| Expanding base rate | 372 | 310 | 13 | 349 | 0.81163 |
| Exploratory 50/50 blend | 192 | 130 | 13 | 169 | 0.39302 |
| Curve plus confirmation gate | 96 | 56 | 35 | 161 | 0.37442 |

`penalty per month = (false alarms + r × missed windows) / 430`

The gate cuts curve-only false alarms from 152 to 56 while increasing misses from 18 to 35. The blend's stronger Brier does not guarantee a lower penalty at this particular decision preference. These are **hypothetical utility units, not dollars, trade profits, or investment returns**. Adjacent twelve-month targets overlap. Counts describe recurring monthly forecast windows, not independent bets or separate recession episodes. Choosing the best slider setting after inspecting the table would create another selection problem.

## A prospective record begins after the idea is specified

The prospective recipe is stored in [prospective-protocol.json](prospective-protocol.json). The application freezes the first successful research capture of each new issue month and records its actual timestamp. It does not pretend a receipt captured later in a month was available on the first day, and it does not backfill missed months.

The first published receipt uses September 2026 signals and covers **December 2026–November 2027**. Its `recordedAt` field contains the actual capture timestamp; neither its nominal issue date nor the research build date substitutes for that timestamp:

| Frozen comparator | Probability |
| --- | ---: |
| Original model | 21.1279% |
| Interaction challenger | 20.6699% |
| Historical base rate | 23.0183% |
| Exploratory 50/50 blend | 22.0731% |

At this initial vintage there is **one receipt, zero matured outcomes, and no prospective accuracy result**. Historical replay scores must not be presented as scores earned by this ledger.

Receipts preserve inputs, model parameters, source provenance, recipe/protocol hashes, code-file hashes, the previous receipt hash, and a SHA-256 receipt hash. A CI receipt also records its Git commit; the first local capture has no CI commit and retains explicit code-file hashes instead. Outcome evaluation is stored separately and requires all twelve actually published USREC observations. Later revisions to recession labels remain possible even after a window is scored.

The chain checks consistency of the supplied records. It is **not independent timestamping, a blockchain, or tamper-proof certification**. A maintainer able to replace the whole history could also recompute its hashes. Public Git history provides an additional review trail, with the limitations of that hosting system.

## Reproduce the comparison

```sh
python3 research/build_model.py --offline --as-of 2026-11-25
python3 research/forecast_ledger.py
python3 research/test_model.py
python3 research/test_innovation.py
python3 research/test_forecast_ledger.py
node --test scripts/*.test.mjs
```

Rebuilding the current snapshot can change its research vintage. Existing valid monthly receipts remain frozen. Full source refresh, provider checks, and JavaScript parity checks are run through `bash scripts/refresh-data.sh`; FRED API access can be supplied through the repository Actions secret documented in the README.

Primary foundations: [New York Fed yield-curve research](https://www.newyorkfed.org/research/capital_markets/ycfaq), [Federal Reserve: no single best recession predictor](https://www.federalreserve.gov/econres/notes/feds-notes/there-is-no-single-best-predictor-of-recessions-20190521.html), [Federal Reserve: recession risk and credit sentiment](https://www.federalreserve.gov/econresdata/notes/feds-notes/2016/recession-risk-and-the-excess-bond-premium-20160408.html), [Chicago Fed financial-conditions methodology](https://www.chicagofed.org/research/data/nfci/current-data), and [NBER business-cycle dating](https://www.nber.org/research/business-cycle-dating). These motivate the economic question; they do not certify this project's models or results.

## Does the historical base rate depend on the economic environment?

The economic-regime trial holds the original model forecast and its 50% weight fixed. For the other half, it uses the latest 180 eligible calendar issue months and groups them by credit and labor conditions. Credit is tight above zero on the Chicago Fed credit subindex. Labor is elevated when HORIZON’s smoothed unemployment gap is at least 0.50 percentage points. Both signals precede the forecast issue by two months. Each group’s positive count is pooled with 24 issue-months at the overall recent rate. An empty group therefore receives the recent pooled rate. The regime labels and pooling strength are design choices. [Chicago Fed credit subindex](https://fred.stlouisfed.org/series/NFCICREDIT) · [Civilian unemployment rate](https://fred.stlouisfed.org/series/UNRATE)

Historical fits use only training issues whose 12-month window ends before the January refit. Every prediction uses the same original-model forecast as the incumbent. The decision requires strictly lower mean squared probability error (Brier) in both the full common replay and the last 120 calendar issue months ending at the latest mature incumbent forecast. The positive outcome means that at least one of the next twelve months is classified as a recession, including continuation. Revised data and retrospective business-cycle dating limit what this replay can establish. [Recession indicator and dating convention](https://fred.stlouisfed.org/series/USREC)

The first November 2026 build scored 430 monthly forecasts and 120 in the latest decade. The incumbent scored 0.14047 and 0.17315. Replacing its expanding base with a recent unconditioned base scored 0.14078 and 0.16176. Adding the credit/labor conditioning scored 0.12831 and 0.17338. The changing prevalence alone helped in the recent decade. Conditioning added value across the longer period and gave up that recent gain.

After inspecting the first comparison, a second experiment estimated the reliability of the regime adjustment from earlier out-of-fold forecasts with completed outcomes. Each January it estimates a bounded least-squares weight from at least 60 eligible observations and applies it for the coming year. Until then the recent pooled rate supplies the prior. This adaptation scored 0.13256 and 0.17338. The latest decade contains 13 positive forecast windows overlapping a single recession. The site also scores each calendar issue month separately so readers can compare forecasts with disjoint target windows within each row.

The dedicated archive freezes both candidates and the incumbent together before the forecast window begins. First captures, issue dates, inputs, weights, and outcomes are auditable as the observations mature. [Interactive trial](https://horizon-macro-observatory.samel23.chatgpt.site/#regimes) · [Monthly replay CSV](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=regimes) · [Prospective receipts](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=regimereceipts)

The exact research files hashed by the first receipt are available in the release history. [First-capture source revision](https://github.com/samuel-mingdao-ma/horizon-macro/tree/75ead8e04bafb9a6ee41e32b61e58a0dd747f185/research)

## What was visible before recession onset?

The target is at least one USREC recession month in the next 12 calendar months. An expansion-issued forecast can precede the onset. A forecast issued inside a recession may also score positive if weakness continues. The episode viewer shows the first USREC month with value one following an observed zero, and counts calendar months back to earlier issues. For the 2020 cycle, February was the peak and March was the first positive USREC month. These hindsight labels are attached after fitting. [USREC definition](https://fred.stlouisfed.org/series/USREC)

Housing permits measure authorizations for future construction. Initial unemployment insurance claims measure the flow of newly filed claims. The experiment uses the six-month percentage change in a three-month mean of permits and the twelve-month percentage change in a three-month mean of monthly claims. Each claims month must contain every Saturday observation. The lag to the forecast issue is two calendar months. A missing input makes that forecast unavailable. Both series are seasonally adjusted and their histories can be revised. [Housing permits, Census Bureau and HUD](https://fred.stlouisfed.org/series/PERMIT) · [Initial claims, Employment and Training Administration](https://fred.stlouisfed.org/series/ICSA)

We specified the joint permits-and-claims model before scoring it, alongside two individual-indicator controls. All models retain the official expanding historical base at 50%. The other half comes from the same ridge-logistic fitting procedure as the original model. Each January the trial fits all four specifications on the same complete training issues. Each training outcome must end before that January. The current issue uses a monthly refit. The two-window criterion is strictly lower Brier error in the full common replay and the trailing 120 calendar issues ending at the latest mature incumbent issue. The displayed current forecast and future receipts are excluded from the historical scores.

The November 2026 replay contains 430 scored issues from January 1990 through October 2025. The existing model’s Brier was 0.14047 overall and 0.17315 in the latest decade. The joint model scored 0.13752 and 0.18670. Permits alone scored 0.13421 and 0.17248. Claims alone scored 0.13950 and 0.18278. All methods had the same 430 and 120 evaluation months. The permits-only improvement in the latest decade was about 0.00067. These tests reuse revised historical observations and overlapping outcomes. Four distinct recession starts appear in the full replay and one in the latest decade.

The original raw forecast averaged 68.1% across 43 matched expansion issues followed by a recession, and blending reduced their mean to 47.5%. The unemployment gap was below 0.50 percentage points in all 43. Across all 394 expansion-issued forecasts, the incumbent averaged 29.2% against an eventual event frequency of 10.9%. Raising every expansion forecast would worsen this average overprediction. In the recent decade the permits-only model reduced expected squared error in the 106 quiet expansion issues from 0.15531 to 0.14484, while its error on the twelve issues preceding the 2020 onset rose from 0.31147 to 0.39093. The paired error differences and retrospective onset labels are available for every issued month. The public archive records the first actual forecasts before their outcomes begin. [Interactive study](https://horizon-macro-observatory.samel23.chatgpt.site/#leading) · [Issue data](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=leading) · [Forecast receipts](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=leadingreceipts)

## Changing the signal weight by economic state

For each issue, the base remains the incumbent’s expanding training prevalence. The signal is the housing-permits-augmented logistic forecast from the preceding experiment. Observations from two months earlier determine the economic state. A negative 10-year minus 3-month spread or a positive Chicago Fed credit subindex flags stress. All other complete observations are classified as normal. Both inputs are rounded to ten decimals at their zero boundary. [Chicago Fed credit series](https://fred.stlouisfed.org/series/NFCICREDIT) · [Housing permits](https://fred.stlouisfed.org/series/PERMIT)

With signal p, base b and weight w, the forecast is b + w(p − b). The primary model fits w to earlier out-of-fold forecasts and their complete outcomes. Let d = p − b. First compute the pooled weight as (Σd(y − b) + 0.5) / (Σd² + 1). For each state compute its weight using only that state's sums and replace the 0.5 in the numerator with the pooled weight. Clip each estimate to [0, 1]. The unit penalty shrinks sparse or weakly identified state weights toward the pooled estimate. Until 60 eligible previous issues are available, both learned weights are 50%. Annual fits use only outcomes whose twelve-month windows end before January. The current monthly refit follows the same maturity rule. Fixed permits, learned pooled permits, and state-weighted original-signal comparisons isolate changes due to the source model and the state. After the first replay, a secondary economic rule was specified with 75% on the permits signal in stress and 25% otherwise, then evaluated once.

In the November 2026 build, the full replay contained 430 mature issues and the trailing decade contained 120. Brier error for the incumbent was 0.14047 and 0.17315. Fixed 50/50 permits scored 0.13421 and 0.17248. Learned state weights scored 0.15308 and 0.26042, and the subsequent 75%/25% rule scored 0.14822 and 0.22567. In the 64 recent stress issues, the learned rule gave a mean risk of 53.9% against 42.6% for the incumbent. Six of those issues were followed by a recession month. The learned model improved mean squared error on the 13 recent positive windows (0.31555 to 0.28193) but increased it on the 107 negatives (0.15585 to 0.25780).

Warning timing uses the site’s existing inclusive 30% threshold, on paired expansion-issued forecasts in the twelve months before the first positive USREC month. A new upward crossing requires an observed previous calendar month below threshold. Missing observations stay missing. The 1990 episode has seven observable lead months. For the three complete episodes, the learned, fixed-permits, 75%/25% and incumbent methods first signaled 11, 12 and 12 months ahead. In 2008 and 2020 the warning was already active at the window boundary. The latest decade has a single observed downturn. Of 106 recent quiet expansion issues, 51 issued an incumbent warning, 52 issued a learned-weight warning and 44 issued a 75%/25% warning. Flags count issue months and overlapping outcomes share recessions. The timing test requires a longer average lead across complete episodes, at least the same number detected, and no higher quiet false-alarm rate in both windows. Forecasts are frozen as actually issued for subsequent verification. [Issue-level comparisons](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=weights) · [Forecast records](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=weightreceipts) · [USREC dating convention](https://fred.stlouisfed.org/series/USREC)

## Persistent tight credit and sudden deterioration

The primary test holds the housing-permits forecast's expanding historical base, 50/50 blend, permit growth, yield slope and labor signal fixed. For observation month m, the slow credit level is the mean of the preceding three calendar months. The shock is the latest monthly NFCICREDIT reading minus that mean. The inputs reach the model two months after their observation month. Each January the candidate and its three controls are fitted on the same complete issues whose full twelve-month outcomes end before January. The prospective monthly forecast has its own refit. The level-only control measures the effect of the common training sample, which starts three months later than the published benchmark. The single-component controls show what each part contributes alone. The probability benchmark throughout is the published permits 50/50 forecast for each issue. [Chicago Fed credit subindex](https://fred.stlouisfed.org/series/NFCICREDIT)

For descriptive comparisons, persistent tightness requires each of the three prior credit levels to exceed zero. Sudden deterioration requires a positive shock strictly above the linear 90th percentile of the preceding 60 shocks. The reference window excludes the current shock. Flags can coincide. Missing source months preserve gaps and a missing threshold yields an unknown shock classification. Forecasts use the two continuous inputs. All score and alarm comparisons use common mature issues. Reducing errors in both windows, raising average lead without losing episode coverage, and strictly reducing quiet-expansion false alarms in each window are separate observable objectives. The threshold stays at the desk's pre-existing 30%.

The November 2026 build scored 430 issues from January 1990 to October 2025. The split model's Brier was 0.13420950 against 0.13420969, a reduction below 0.0000002. Its recent-decade Brier rose to 0.17710023 from 0.17247537. Its full-sample advantage over the matched level fit (0.134380) was larger than its advantage over the published benchmark. Both months of reduced false alarms, May and June 1999, belonged to the same expansion. All three added alerts occurred in November 2008 through January 2009 during an established recession. In the full replay, 17 of the 20 issues with both flags had a positive future horizon. Thirteen of these 17 were issued during a recession. In the latest decade just two issues had both flags, and neither had a positive outcome. The joint frequency includes repeated views of the same cycle and cannot be treated as a standalone probability of a new onset.

The live archive freezes the two inputs, trailing threshold, 64 source-month readings, the identical base rate and all five forecasts with model parameters and dates for independent reconstruction. History uses revised observations and retrospective recession dating. [Inspect the experiment](https://horizon-macro-observatory.samel23.chatgpt.site/#credit) · [Monthly replay](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=creditdynamics) · [Frozen forecasts](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=creditreceipts)

## Recession onset conditional on an expansion at issue

Every month the desk can issue a conditional forecast, assuming the U.S. is in expansion at the forecast origin. Real-time publication never queries the current USREC value as a predictor or a switch. Retrospective scoring requires a zero at the origin and twelve consecutive subsequent monthly labels. A positive outcome is the first zero-to-one transition in that forward window. On those expansion origins, a subsequent recession month and a new recession onset have the same binary outcome, allowing the original published permits forecast to be scored without modifying it. USREC begins a recession in the month after the dated business-cycle peak. NBER announces turning points with a lag. [FRED USREC](https://fred.stlouisfed.org/series/USREC) · [NBER business-cycle dating FAQ](https://www.nber.org/research/business-cycle-dating/business-cycle-dating-procedure-frequently-asked-questions)

The candidate puts half its weight on a ridge-logistic permits signal and half on the onset frequency among the same eligible expansion training issues. The four predictors, two-month feature delay, regularization, coverage checks and split weight follow the permits benchmark. Annual expanding replay fits and the current monthly refit admit only labels whose twelve-month horizon ended before the refit. Hybrid forecasts replace just the signal or just the historical base. The base rate alone provides another check. The experiment inherits the 30% alert threshold. Success on all objectives requires a strict Brier improvement, fewer quiet-expansion false alarm months, a strictly longer mean lead and at least as many detected complete recession episodes in each calendar window.

The November 2026 replay spans 430 mature benchmark issues from January 1990 through October 2025. Removing 36 recession origins leaves 394 paired expansion forecasts, including 43 positive forecasts across four distinct starts. Three starts have all twelve pre-onset months observable. The trailing 120 calendar months contain 118 expansion issues, 12 positives from a single start, and two recession origins. Among the 394 expansions, Brier fell from 0.109793 to 0.093068 and quiet false alarms from 97 to 66 out of 351. Before eventual onsets the candidate flagged 37 of 43 issues against 40 for the benchmark, and mean squared error for these positive issues rose from 0.30292 to 0.37206. The average lead for the three complete cycles fell from 11.67 to 11.33 months. First warning in the 2001 episode moved from May to June 2000. Both models were above threshold twelve months before the 2008 and 2020 starts. In the 2020 case only the onset model had just crossed from below.

In the trailing decade Brier fell from 0.169866 to 0.149346 and quiet alerts from 50 to 39 of 106. Retaining the original signal and changing only the prior scored 0.149510. The expansion prior alone scored 0.095605 with zero alerts at 30%. Across the full replay, the onset model outscored the prior alone (0.105300). A secondary scoring check also requires the two-month-lagged signal month to be in expansion, holding the fitted forecasts fixed. This leaves 386 issues overall and 116 recently. Candidate and benchmark Brier errors are respectively 0.09362 and 0.10911 overall, and 0.14859 and 0.16835 recently. These overlapping monthly issues include few independent turning points. Revised macro inputs and retrospective cycle labels limit historical inference.

The cloud research job freezes issue-time model parameters, priors and all five probabilities before the forecast horizon starts. The outcome calculation waits for all 13 labels. It scores expansion origins, counts recession origins separately and leaves incomplete horizons pending. [Interactive replay](https://horizon-macro-observatory.samel23.chatgpt.site/#onset) · [Monthly forecasts](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=expansion) · [Prospective archive](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=expansionreceipts)


## Can accelerating risk recover the lost month before 2001?

The alert decision uses the existing expansion-origin forecast of a new recession in the following twelve months. The baseline sounds at 30%. Both overlays also consider an issue below 30% when risk has reached 20%, the latest month is rising and the change over three months is positive. If the observed average monthly rise takes risk across 30% within another three months, the primary rule alerts. A stricter comparison allows only one month. Both rules were specified before running this replay. The 2001 delay that motivated it was already known. [Interactive risk-momentum study](https://horizon-macro-observatory.samel23.chatgpt.site/#momentum)

Every issue applies its own coefficients and prior to four consecutive months of lagged inputs. This prevents a January refit from creating a jump in the measured pace. All three policies issue the same conditional probability. A missing path falls back to the level alarm when the current probability exists. The first three historical issues have no complete lookback. Historical observations can be revised. Prospective monthly records freeze both the inputs and decisions before the outcome window starts.

| November 2026 replay | Level only | Project three months | Project one month |
|---|---:|---:|---:|
| Quiet expansion months alerted, full history | 66 / 351 | 77 / 351 | 72 / 351 |
| Pre-onset months alerted, full history | 37 / 43 | 38 / 43 | 37 / 43 |
| Quiet expansion months alerted, recent decade | 39 / 106 | 45 / 106 | 44 / 106 |
| Pre-onset months alerted, recent decade | 10 / 12 | 10 / 12 | 10 / 12 |
| First alert before April 2001 onset | 10 months | 11 months | 10 months |

The 394 mature expansion issues have a Brier error of 0.09307 and log loss of 0.31483. The 118 recent mature issues have a Brier error of 0.14935 and log loss of 0.44574. These values coincide across decision rules by construction. The three complete historical episodes had lead times of 10, 12 and 12 months under the level alarm. Only 2001 gained lead with the primary overlay. The recent decade contains one complete episode, already detected at the twelve-month ceiling. The 1990 lead-up is partial. One quiet forecast is counted for each alerted issue whose next twelve months have no recession onset.

May 2000 scored 25.69%, up 7.44 percentage points in one month and 9.30 points in three. In February 2019 all three readings were higher, at 28.60%, +8.89 and +11.10 points. The following onset in March 2020 was thirteen months away. Any deterministic alert using only these readings, with alert status nondecreasing in each, that catches May 2000 also adds at least this quiet month. This argument is specific to the two forecasts, their data vintage and the twelve-month outcome. For a month after the peak as the first recession month, see the series definition. [FRED USREC](https://fred.stlouisfed.org/series/USREC)


## Do permits, labor and credit confirm a sub-threshold pace alarm?

This study adds confirmation to the existing three-month pace rule. Every original 30% alarm still fires. A sub-threshold pace alarm can fire when three observed pressures coincide. Smoothed permits must be below their level six months earlier, smoothed initial unemployment claims above their level twelve months earlier, and the Chicago Fed credit index higher than three months earlier. A higher credit index indicates relative tightening even below zero. A second definition requires all three indicators to be moving adversely over the past three months, comparing the two growth rates and the credit index at their respective endpoints. A third accepts two of the primary pressure votes. Each rule requires a complete set of its three votes before adding a warning. Economic inputs have a two-month observation lag. [Building permits](https://fred.stlouisfed.org/series/PERMIT) · [Initial claims](https://fred.stlouisfed.org/series/ICSA) · [NFCI credit subindex](https://fred.stlouisfed.org/series/NFCICREDIT)

| November 2026 research build | Quiet alerts, full history | Quiet alerts, recent decade | First alert for April 2001 |
|---|---:|---:|---|
| 30% level | 66 / 351 | 39 / 106 | June 2000 |
| Extra pace alert without confirmation | 77 / 351 | 45 / 106 | May 2000 |
| All three pressure votes | 66 / 351 | 39 / 106 | June 2000 |
| All three worsening over three months | 69 / 351 | 42 / 106 | June 2000 |
| Two of three pressure votes | 71 / 351 | 43 / 106 | June 2000 |

All five policies use the same expansion-origin probabilities. Brier errors are 0.09307 on 394 mature expansion issues and 0.14935 on 118 recent issues. In the full replay, the original rule alerted on 37 of 43 pre-onset months, the unconditional pace overlay on 38, and each confirmed rule on 37. The recent comparison contains one complete episode, already detected at the twelve-month limit. The full sample contains three complete lead-ups and one partial lead-up. Each quiet warning is one issue month with no recession onset in months one through twelve.

The known cases motivated the experiment. At the May 2000 issue, permits were up 3.38%, claims were down 7.90% and the credit index eased from +0.1032 to +0.0658. At the February 2019 issue, permits were down 3.25%, claims were down 9.52% and credit tightened from −0.0945 to +0.0445. The two cases received zero and two pressure votes. The second onset fell thirteen months after its issue. Removing the requirement for full confirmation allowed more quiet alerts and never restored May.

For each known case the page decomposes its three-month increase in published risk. Along a straight path between the two feature vectors, each term integrates its marginal effect using that issue's fitted logistic coefficients and fixed historical prior. This yields additive model contributions in percentage points. Yield-curve flattening contributed +10.06 pp in May 2000 and +10.08 pp in February 2019. The total changes were +9.30 pp and +11.10 pp. The labor input to this probability is the unemployment gap. Initial claims enter the separate warning vote. Interpreting model contributions this way describes the fitted forecasts and carries no causal interpretation.

The three rules were fixed before this replay. The historical economic observations and cycle dates can be revised. Prospective records freeze the co-issued model, risk path, dated economic readings and all five decisions before the outcome window opens. [Case comparison and monthly evidence](https://horizon-macro-observatory.samel23.chatgpt.site/#confirmation)


## Which Treasury yield drives a sub-threshold pace warning?

For each forecast month, take four consecutive monthly averages ending two months before the issue. The signed contribution from bills is the change in the three-month rate, S. The contribution from the ten-year yield is the negative of its change, −L. Net flattening is S − L. A negative contribution offsets the other leg. The original forecast spread uses the Treasury bill's discount-basis quote and the ten-year constant-maturity yield. The units here are basis points of yield. The page separately divides the fitted probability effect of the spread along the existing straight-line input path, preserving both signs and the sum in probability points. Observed changes in yields describe prices prevailing in the market and do not identify the cause of a move. [Three-month bill](https://fred.stlouisfed.org/series/TB3MS) · [Ten-year Treasury](https://fred.stlouisfed.org/series/GS10)

All policies preserve the 30% alarm and the original expansion-origin probability. Only additional three-month pace alerts face the new filter. The first three filters were fixed before running the replay. The primary filter requires positive net flattening and a short-rate increase larger than the flattening contribution from the long end. Two stricter filters also require a flat or rising ten-year yield, or a bill yield that rose in all three monthly steps. The fourth filter was designed after inspecting the cases and the extra quiet alerts. It requires a rising bill, a flat or falling ten-year yield, and a bill rise at least twice the magnitude of the ten-year fall. Both historical evaluation periods were visible at design time.

| November 2026 replay | Quiet alerts, full history | Quiet alerts, recent decade | Lead before April 2001 |
|---|---:|---:|---:|
| Original 30% alarm | 66 / 351 | 39 / 106 | 10 months |
| Pace without a yield filter | 77 / 351 | 45 / 106 | 11 months |
| Short-end led | 69 / 351 | 41 / 106 | 11 months |
| Short-end led, ten-year yield flat or rising | 68 / 351 | 40 / 106 | 10 months |
| Short-end led, bills up three months in a row | 69 / 351 | 41 / 106 | 11 months |
| 2:1 split with ten-year yield flat or falling, designed after replay | 66 / 351 | 39 / 106 | 11 months |

In May 2000 the short rate rose from 5.20% to 5.69%, while the ten-year yield fell from 6.28% to 6.26%. In February 2019 the corresponding moves were 2.13% to 2.37% and 3.00% to 2.83%. Bills rose in all three monthly steps in both cases. The short leg accounts for about 96% and 59% of net flattening respectively. Splitting the fitted curve effect yields +9.67 and +0.39 probability points in May and +5.90 and +4.18 in February. In two other short-led quiet issues, February 2006 and September 2022, the ten-year yield also rose, by 27 and 15 basis points. The 2:1 filter screened those cases and February 2019. For May, a three-basis-point higher ending ten-year yield would switch the sign of its change and defeat that screen with the other inputs held fixed.

There were 394 mature expansion-origin forecasts in the full sample and 118 in the recent decade. Brier error is 0.09307 and 0.14935 respectively under all policies. The post-hoc rule produced one extra positive issue across the full period and no extra alerts of either kind in the recent decade. That decade overlaps the full replay. Its only complete recession already had twelve months of warning at the original level threshold. Historical observations can be revised, and the extra success comes from the known case. The rule remains experimental. Monthly receipts freeze the yield path, conditional probability, and all six decisions before the outcome window begins. [Yield-leg replay and prospective record](https://horizon-macro-observatory.samel23.chatgpt.site/#curvelegs)


## Does the extra month survive nearby ratios and small long-rate changes?

The November 2026 sensitivity study freezes a grid of twenty rules. Flat bands are 0, ±2, ±5 and ±10 basis points. Ratios are 1.50, 1.75, 2.00, 2.25 and 2.50. The reference for this exercise is ±5 bp and 2:1. A zero band and 2:1 reproduce the earlier exploratory rule. The two motivating cases and both historical windows had already been examined. [Interactive sensitivity matrix](https://horizon-macro-observatory.samel23.chatgpt.site/#stability)

For each issue S is the rise in the three-month bill yield and L is the signed change in the ten-year yield over the same three months. Both are measured in basis points, with the last observation two months before forecast issue. The extra pace alert requires a rising bill and actual spread flattening, S − L > 0. A long move inside the inclusive band is treated as flat for the ratio and sign tests. Outside the band, only a falling long yield can qualify, and S must be at least the specified ratio times the size of that decline. The 30% baseline continues to trigger regardless of either leg. [Bill yield](https://fred.stlouisfed.org/series/TB3MS) · [Ten-year yield](https://fred.stlouisfed.org/series/GS10)

For S > 0, band d and positive ratio r, the admissible L values satisfy L ≥ −max(d, S/r), L ≤ d and L < S. The replay intersects that admissible interval with the entire [L − 3, L + 3] interval. A possible supplemental alarm needs overlap. A guaranteed one requires full containment. Each quiet issue is allowed its own most adverse perturbation when computing the upper bound on false alarms. A guaranteed lead uses issues that alert throughout the interval. The two published controls, bill movement and conditional probability remain fixed. This test measures sensitivity to the long-rate input at the decision stage.

| November 2026 grid | Observed joint passes | Joint passes under ±3 bp | Failure under stress |
|---|---:|---:|---|
| Zero band | 5 / 5 | 0 / 5 | May 2000 can be lost at every ratio |
| ±2 bp band | 5 / 5 | 4 / 5 | At 1.5:1, February 2019 can be added |
| ±5 bp band | 5 / 5 | 4 / 5 | At 1.5:1, February 2019 can be added |
| ±10 bp band | 5 / 5 | 4 / 5 | At 1.5:1, February 2019 can be added |

All twenty rules added only May 2000 on observed rates relative to the 30% baseline. The twelve passing stressed combinations all preserved eleven months of lead before the April 2001 onset, alongside at most 66 quiet alerts out of 351 full-history quiet issues and 39 out of 106 recent quiet issues. The failure mechanisms differ. The zero band can suppress the May warning when the long move changes from −2 to +1 bp. At 1.5:1 the February 2019 bill move of +24 bp covers a long decline of 16 bp at equality, within one basis point of the observed −17. The ±5 bp, 2:1 reference instead allows long moves from −24.5 to +5 bp in May and from −12 to +5 bp in February. The February observation can reach that lower boundary with a +5 bp shift even though it stays outside it under ±3 bp stress. The study reports this boundary without using it to select a further threshold.

Brier errors were 0.09307 on 394 mature expansion-origin issues and 0.14935 on 118 recent issues for every rule. The same forecast probabilities were scored against the same outcomes. There is just one incremental historical hit and the recent decade overlaps the full sample. A monthly ledger freezes the co-issued yields, probability and all twenty actual decisions. Guaranteed and possible alarms are stored as sensitivity bounds, while only actual decisions enter forward warning counts. [Grid replay CSV](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=stability) · [Frozen decisions](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=stabilityreceipts)

## Joint stress on Treasury observations and conditional risk

Each forecast uses its own historical fit and training prevalence to reprice the four dated input vectors. A historical forecast originating in January and a live monthly refit can use different models even when their feature dates overlap. Only the Treasury spread changes. The yield series are monthly GS10 and TB3MS. The movement of a spread can reach twice the shock radius when the two yields move in opposite directions. Likewise, a three-month change in one yield can move by twice the radius when its two observation dates move in opposite directions. [Ten-year yield](https://fred.stlouisfed.org/series/GS10) · [Three-month bill](https://fred.stlouisfed.org/series/TB3MS)

For a radius of 3 or 5 basis points, the replay allows the two rate levels at each of the four dates to vary independently anywhere in the interval. It recomputes risk, one- and three-month changes in risk, the projected 30% crossing and the 5 bp flat-band, 2:1 confirmation. The 30% comparison uses the same repriced inputs as the extra alert. Monotonicity yields the exact probability extremes. For decisions, continuous interval bounds exclude impossible outcomes and explicit price paths verify feasible outcomes. The solver subdivides uncertain boxes and reports any remaining uncertainty. All decisions in the November 2026 replay were resolved.

| Allowed movement per yield and month | Lead before April 2001, months | Full-sample Brier | Recent-decade Brier | Extra quiet issues possible, full / recent |
|---|---:|---:|---:|---:|
| Observed | 11 | 0.09307 | 0.14935 | 0 / 0 |
| ±3 bp | 11 | 0.08900–0.09732 | 0.14432–0.15450 | 3 / 3 |
| ±5 bp | 10–11 | 0.08640–0.10026 | 0.14104–0.15799 | 7 / 6 |

The pure 30% rule gave ten months of lead before April 2001 on observed yields. The samples contain 394 and 118 mature expansion-origin forecasts, including 351 and 106 quiet months. Brier endpoints assign the sign of the current spread shift after observing the outcome. They quantify sensitivity and carry no likelihood. A persistent narrowing of the spread by six basis points, implemented by raising bills and lowering ten-year yields by three basis points at every date, worsens Brier to 0.09368 and 0.15012 respectively.

The extra quiet-month counts are monthly possibilities. Overlapping issues reuse Treasury observations, so adding their marginal maxima yields an upper bound. A separate calendar replay uses each changed observation consistently across all forecast windows. With the September 2018 bill and ten-year yield down 2 and 3 bp, respectively, and the December readings up by the same amounts, the February 2019 estimate is 28.31%. The three-month increase is 10.62 percentage points. Bills rise 28 bp over the quarter and the ten-year yield falls 11 bp, bringing the 2:1 rule into play. The calendar replay produces 67 quiet alarms against the matched 30% rule's 66 in the full sample and 40 against 39 in the recent decade. In a separate path, shifting the December 1999 readings down 2 and 5 bp and the March 2000 readings up 2 and 5 bp moves the ten-year quarterly change from −2 to +8 bp. Risk rises 8.12 percentage points over three months but the May warning disappears. June is the first alert in this history.

The warning rule and motivating episodes were selected on the same revised data. These counterexamples establish what can fail within the specified perturbations. They do not estimate how often such measurement changes occur. Live forecasts and observed decisions continue to be frozen in the existing archive, which also preserves the dated inputs needed to reproduce a sensitivity test. [Interactive replay](https://horizon-macro-observatory.samel23.chatgpt.site/#jointstress) · [Monthly evidence](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=jointstress)

## How often the yield warning survives an empirical timing change

The small move has an observable definition. Shift a monthly averaging window one common trading session earlier, keeping the number of paired daily quotes fixed. For either yield, the shift in basis points equals 100 times the difference between the previous and current month’s last quoted rates in percent, divided by the current count of paired trading days. Both months need at least 15 common sessions and a following source month confirms completion. This measures sensitivity to the choice of averaging dates. Actual yield revisions and future rate shocks would require their own calibration. [Three-month bill daily observations](https://fred.stlouisfed.org/series/DTB3) · [Ten-year daily observations](https://fred.stlouisfed.org/series/DGS10)

The November 2026 build has 16,210 joint quote days and 777 completed monthly pairs of shifts. The diagnostic for the May 2000 issue ends in February 2000 and uses 457 months. The standard deviations were 2.63 bp for bills and 1.73 bp for ten-year yields, with correlation 0.609. At the latest issue’s cutoff, 775 months yield 2.12 bp, 1.55 bp and 0.534 respectively. Using the latest entire donor bank to simulate the 2000 example would place future rate regimes in that replay.

Each simulated calendar copies the two signed offsets together in six-month blocks, with a randomized initial block phase. Only contiguous historical blocks ending before the first simulated month of each new block are eligible. Adjacent issues reuse the same offset for a shared observation month. Each forecast retains its original fitted model and training prevalence. Rates, onset probabilities, one- and three-month risk changes, confirmation and the matched 30% rule are repriced on that calendar.

The primary test requires the May 2000 warning, at least eleven months of lead and at least one month of lead beyond the matched 30% rule. Full and recent Brier scores must both stay at or below their observed values (0.09307 over 394 forecasts and 0.14935 over 118). For quiet expansion months, each period’s alert count must stay within both its unperturbed 30% count (66/351 and 39/106) and that simulation’s repriced threshold count. Every gate uses the same draw and the two samples overlap. The stricter secondary test adds nonincreasing log loss in both windows.

| Sampling specification | 2001 lead retained | Both Brier scores hold | Both quiet limits in both samples | All conditions |
|---|---:|---:|---:|---:|
| Historical six-month blocks | 98.71% | 31.40% | 27.86% | 10.025% |
| Same draws, each yield capped at ±3 bp | 100.00% | 35.12% | 36.13% | 14.025% |
| Same draws, each yield capped at ±5 bp | 99.04% | 33.95% | 31.17% | 11.70% |
| Independent paired months | 99.29% | 31.40% | 26.62% | 9.53% |

In the primary run, 19,742 paths retain the lead, 6,190 also meet the Brier condition and 2,005 pass the two false-alarm comparisons. Adding the log-loss condition leaves 1,859. Comparing quiet warnings only against a repriced threshold admits 5,866 jointly passing paths. Requiring the observed 66/39 caps alone admits 2,005 on this data vintage. The February 2019 forecast triggers a false warning in 1,141 simulations, including 785 in which the repriced 30% threshold stays silent.

The 95% Wilson interval for the primary joint share is 9.62% to 10.45% for 20,000 simulated calendars. It describes sampling error conditional on a fixed donor bank and method. Revised macro inputs, a post-hoc choice of the 2:1 cutoff, a single incremental 2001 warning and uncertainty about the perturbation mechanism all limit inference beyond the historical experiment. Each draw’s results and signed changes in proper scores are available for independent aggregation. [Interactive simulation](https://horizon-macro-observatory.samel23.chatgpt.site/#pathsimulation) · [Simulated paths CSV](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=pathsimulation)

## Majority confirmation around the 30% threshold

The diagnostic defines near-threshold issues as observed risk from 28% through 32%, inclusive. A false upward flip starts with an observed-off warning in a mature expansion issue with a quiet twelve-month outcome. Its frequency uses all 20,000 outer paths for that issue. The monthly file includes every scored origin and separates crossings of 30% from supplemental warnings generated below the repriced threshold. These counts use the same four-month yield observations as the original warning. [Monthly evidence](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=majority)

For each warning on an outer path, the inner vote adds a historical four-month sequence of paired bill and ten-year timing offsets to the evaluated yields. All contiguous historical donor sequences ending before the issue’s earliest feature month receive equal weight. Each vote recomputes the same forecast, pace and yield-leg conditions. The outer alert is confirmed only if more than half the inner votes support it. A tie withholds the warning. The procedure keeps the original published probability for scoring at the evaluated yields. The chronological donor restriction and shared historical outcomes make this a retrospective robustness exercise.

| Quiet issue | Observed risk | 30% crossings | Supplemental alarms below 30% | All original false alarms | Confirmed false alarms |
| --- | ---: | ---: | ---: | ---: | ---: |
| October 2025 | 29.918% | 6,709 | 0 | 6,709 | 6,326 |
| September 2025 | 29.891% | 6,163 | 0 | 6,163 | 5,941 |
| June 2025 | 29.726% | 2,579 | 0 | 2,579 | 2,450 |
| February 2019 | 28.601% | 356 | 785 | 1,141 | 1,112 |

The November 2026 primary replay retains the 2001 lead on 19,742 of 20,000 paths under either alarm. The Brier constraint passes in both samples on the same 6,280 paths. Requiring the quiet-month count to stay within both the observed 30% counts (66 full, 39 recent) and the matched 30% counts in both samples yields 5,571 passing paths before confirmation and 5,898 after confirmation. The joint pass count rises from 2,005 to 2,108. The paired change is +0.515 percentage points, with 103 gains and zero losses. Its approximate 95% Monte Carlo interval is +0.388 to +0.642 percentage points, using simultaneous Bonferroni-adjusted Wilson bounds on the two discordant proportions. A fresh seed produces 466 versus 491 joint passes over 5,000 paths (+0.50 points). These intervals describe simulation uncertainty for the specified data and sampling mechanism.

The full sample contains 394 scored expansion issues and the recent decade contains 118. On unperturbed yields, confirmation changes none of their issued decisions. In the primary simulation, every other complete episode preserves its previous lead or detection on every path. Adding both log-loss constraints yields 1,859 versus 1,952 joint passes. The same 2:1 rule and the same historical episodes informed earlier experiments, so a new seed provides a simulation replication while prospective performance still needs subsequent outcomes. [Interactive evaluation](https://horizon-macro-observatory.samel23.chatgpt.site/#majority) · [Paired paths](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=majoritydraws)

## Probability averaging under historical yield perturbations

The November 2026 replay pairs the same 20,000 six-month-block Treasury histories across policies. At every issue the forecast integrates over all consecutive four-month short-bill and ten-year timing-offset sequences ending before its earliest input month. The issue’s fitted coefficients and prior are fixed. Each eligible sequence has equal weight. Averaging the resulting probabilities first gives new levels and three-month changes to compare with the existing warning thresholds. The yield-leg rule and strict majority of original donor-level votes still apply. The score-only control keeps the majority warning dates while scoring the new probabilities. [Monthly forecasts and score changes](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=averagerisk)

| Scored expansion issues | Majority forecast Brier | Averaged forecast Brier | Quiet-month contribution | Pre-onset contribution |
| --- | ---: | ---: | ---: | ---: |
| Jan 1990–Oct 2025, 394 issues | 0.09306819 | 0.09307290 | +0.000002310 | +0.000002402 |
| Nov 2015–Oct 2025, 118 issues | 0.14934614 | 0.14934491 | −0.000003237 | +0.000002006 |

Each contribution sums the change in squared error for the indicated group and divides by **all** issues in its window. The 106 quiet months explain the recent improvement. The 12 recent pre-onset forecasts collectively worsened. Mean absolute movement in observed probability was only 0.00242 percentage points. Every primary draw kept the same alarm dates under both policies, including the extra month before 2001 in 19,742 draws. Historical false-alert counts stayed at 66 and 39. The probability-only control therefore reproduces the entire candidate joint result. Each scored probability influences Brier even when it leaves the 30% decision unchanged.

The established joint test compares each window’s Brier to its raw unperturbed historical score. It also requires the extra month of lead and false-alert counts within both the observed 30% limit and the raw 30% count on the same simulated path. The majority benchmark passed 2,108 paths. Averaging passed 2,060, with four gains and 52 losses. The paired change of −0.240 percentage points has a conditional 95% Monte Carlo interval of −0.347 to −0.133 points. A separate, stricter comparison asks whether both Brier scores improve on the corresponding majority forecasts on the very same path. All 20,000 full-sample scores rose, all 20,000 recent scores fell, and none improved in both windows. An independent seed returned 481 joint passes versus 491 among 5,000 paths. [Paired simulations](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=averagedraws)

In an exploratory check, each empirical donor and its simultaneous sign reversal across both yields and all four months enter the probability average with equal weight. This removes the average direction of the pricing perturbation while retaining magnitudes and paired dependence. The observed full-window Brier still rose by 0.000003181 and recent Brier fell by 0.000001466. The symmetric average passed 2,081 of 20,000 paths (10.405%). Changing when a monthly Treasury average is sampled by one trading session represents a specific source of measurement sensitivity. The replay reuses revised macroeconomic data, overlapping forecast windows and the same historical recessions. The November 2026 issue covers December 2026 through November 2027 and awaits a mature outcome. [Interactive comparison](https://horizon-macro-observatory.samel23.chatgpt.site/#averagerisk)

## Calibration by forecast band using publicly dated expansion outcomes

The November 2026 replay ranks 43 expansion forecasts followed by an onset using their observed error. For an onset, both the shortfall from one and its square rank lower probabilities first. April 2000 leads at 18.24%, twelve months before onset. February 2020 at 23.79% and January 2020 at 24.38% refer to the same recession. Scoring all 394 eligible expansion issues restores the quiet outcomes that the ranking excludes. [Monthly forecasts and training counts](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=segmentcal)

The bands start at 0%, 10%, 20%, 30% and 40%. At each forecast date take earlier walk-forward forecasts in a dated expansion from the month after a trough through its peak. An origin enters training only after its twelve-month outcome window has closed and the NBER has published the peak determination for that expansion. For an eligible origin the outcome is one when the month after the peak falls in its forecast window. This gives a conservative confirmation date for quiet outcomes as well. The latest eligible training origin in this replay is February 2020. Forecasts from the subsequent expansion remain in the evaluation when their outcomes are mature. Revised economic inputs and the inherited walk-forward model limit what can be inferred about real-time performance. [Official NBER announcements](https://www.nber.org/research/business-cycle-dating/business-cycle-dating-committee-announcements)

Within each band the adjustment is the sum of observed outcomes minus forecast probabilities divided by the number of eligible forecasts plus 24. An empty band leaves the raw probability unchanged. The fitted map stays fixed across the four readings used for that issue’s probability, risk momentum and yield-curve warning. The original majority of historical rate perturbations must still support a warning. April 2000 had no settled forecasts in the 10–20% band. In May 2000 the 20–30% band had one eligible positive, lifting the forecast from 25.69% to 28.53%. In February 2020 it had three positives among 28 origins and lowered the forecast from 23.79% to 16.39%.

| Observed yields | Issues | Majority Brier | Calibrated Brier | Quiet contribution to change | Pre-onset contribution |
| --- | ---: | ---: | ---: | ---: | ---: |
| Jan 1990–Oct 2025 | 394 | 0.09306819 | 0.10196843 | +0.01244959 | −0.00354935 |
| Nov 2015–Oct 2025 | 118 | 0.14934614 | 0.18012038 | +0.03072703 | +0.00004720 |

The contribution of a group divides its total change in squared error by every issue in its evaluation window. In the recent decade, the 36 forecasts in the highest band averaged 53.97% before calibration and 64.39% afterwards. Two forecast windows contained an onset. This band alone added 0.03468 to the decade’s Brier, more than its total increase of 0.03077. In July 2023, for example, the correction raised a quiet forecast from 57.31% to 68.05% using 19 positive outcomes among 28 certified high-band months. Adjacent twelve-month windows share outcomes, so counting them as independent recessions would overstate the evidence.

The May 2000 advantage over the 30% line survived on 19,742 of the 20,000 matched histories under both rules. Calibration removed 289 simulated false-alert month observations, with the observed totals of 66 and 39 unchanged. The benchmark joint test compares full and recent Brier to their original unperturbed scores and requires both windows’ false alerts within the original and path-matched 30% limits. Its pass count fell from 2,108 to zero. Every path also had higher Brier in both windows than its own majority-confirmed forecast. Keeping the old alerts and changing the scores alone still produced zero joint passes. A fresh seed yielded 491 benchmark passes and zero calibrated passes in 5,000 histories. Both seeds reuse the same recession episodes. [Paired path results](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=segmentdraws)

A sensitivity check excluded incomplete expansion histories and admitted each remaining expansion as a block only after all of its origins had mature, dated outcomes. Three complete expansions supplied 321 labelled origins by the latest issue. Observed Brier was 0.09907107 full sample and 0.17650107 recent decade, with 65 and 39 observed false-alert months. Joint passes remained at zero on both seeds. The historical 2020 warning moved from twelve months of lead to ten. It was later on 19,879 of 20,000 simulated paths. [Interactive calibration experiment](https://horizon-macro-observatory.samel23.chatgpt.site/#segmentcal)

A second exploratory safeguard used a correction only after it had reduced cumulative squared forecast error within that band. The comparison uses the raw and primary calibrated forecasts as each would have been computed at the earlier issue date. Their outcomes must meet the same public-label and completed-horizon checks before contributing. When that historical sum is zero or positive, the issue uses its raw probability in that band. The safeguard adjusted 112 of 394 observed forecasts and left all warning decisions unchanged across the 20,000 primary histories. Full and recent Brier were 0.10119981 and 0.17871761. Both scores rose on every path relative to majority confirmation, leaving zero joint passes under either seed. In July 2023 the high-risk correction still qualified on earlier settled forecasts and still raised risk by 10.73 percentage points. Earlier gains within one band can outlast the economic conditions that produced them. [Calibration safeguards](https://horizon-macro-observatory.samel23.chatgpt.site/#segmentcal)

## When do several non-rate indicators support a high recession probability?

The November 2026 replay uses the November 2015–October 2025 expansion-issued evaluation window, which contains 118 mature forecasts. Of 36 original probabilities at or above 40%, two had a recession onset in the subsequent twelve months. All 36 also exceeded 40%. The August 2019 issue used June data and the October 2019 issue used August data. Both windows include the March 2020 onset. The other 34 are quiet under this outcome definition, including June 2020, when the available April observations captured an economic contraction that had already begun. [High-risk signals](https://horizon-macro-observatory.samel23.chatgpt.site/#highrisk)

| Signal | Median level, onset / quiet | Median three-month change, onset / quiet | Deterioration, onset / quiet |
| --- | ---: | ---: | ---: |
| Initial-claims growth | −0.57% / +3.94% | +3.390 / +0.461 pp | 2/2 / 17/34 |
| NFCI credit subindex | −0.0062 / +0.0794 | +0.0385 / −0.0485 index units | 2/2 / 8/34 |
| Building-permit growth | +4.42% / −2.24% | +5.037 / +0.254 pp | 0/2 / 16/34 |

Claims growth is the twelve-month change in the three-month mean of calendar-month weekly initial-claims averages. Permits growth is the six-month change in the three-month mean of monthly building permits. Credit is the monthly average of the Chicago Fed’s weekly credit subindex. Rising claims growth, a rising credit index and falling permit growth each cast a deterioration vote. Observations lag the issue by two months. The three-month comparison uses the exact earlier calendar month and flat readings cast no vote. The rate-path replay recomputes the conditional probability at every reading using the non-rate evidence available for that reading. Revised source data and overlapping outcomes from a single recent recession limit generalization. [Monthly evidence](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=highrisk)

The primary rule uses the positive part of the earlier high-band residual correction after at least two signals deteriorate. The raw probability must already exceed or equal 40%, and 24 pseudo-observations with zero residual still shrink the correction toward zero. Only previously settled origins whose horizons have ended and whose closing NBER peak has been announced can train that correction. In the observed recent sample, 2/2 onset origins and 11/34 quiet origins qualified for a positive increase. All-three deterioration selected zero onset origins and four quiet origins. Claims plus credit selected both onset origins and seven quiet origins. The recent Brier contributions from the primary increases were −0.00158222 across two onset issues and +0.01161065 across eleven quiet issues. Both contributions divide total squared-error changes by all 118 recent issues.

| Upward correction | Full-sample Brier | Recent-decade Brier | Joint passes / 20,000 |
| --- | ---: | ---: | ---: |
| Original majority forecast | 0.09306819 | 0.14934614 | 2,108 |
| Every high-band forecast | 0.10283315 | 0.18402876 | 0 |
| At least two signals | 0.09600366 | 0.15937457 | 0 |
| All three signals | 0.09444868 | 0.15330902 | 0 |
| Claims and credit | 0.09427882 | 0.15512521 | 0 |
| Claims and permits | 0.09572133 | 0.15755838 | 0 |
| Credit and permits | 0.09490087 | 0.15330902 | 0 |

Each increase starts above the 30% alarm threshold. A sub-threshold pace alarm requires current risk to exceed both the start and the previous reading. An earlier reading raised above 40% already violates that condition. All warning months therefore match the original majority decision. The score-only control reproduces the primary joint result. On observed rates, first warning before the 2001 recession was May 2000 with eleven months of lead, compared with ten using 30% alone. Observed false counts stayed at 66/39. The extra lead survived in 19,742 primary paths. Both historical and repriced quiet limits held in 5,898. Every correction tested raised Brier in both windows on all 20,000 primary paths and 5,000 second-seed paths, yielding zero passes against either the established joint test or the stricter test requiring lower Brier on the paired path. The independent seed gave the majority rule 491 joint passes.

For a common multiplier `λ` between zero and one on the primary probability increase `u`, the exact change in mean Brier is `λL + λ²Q`, where `L = mean(2u(p−y))` and `Q = mean(u²)`. On observed yields the full-window values are 0.00231632 and 0.00061915. Recent values are 0.00891323 and 0.00111521. Both windows also had positive slopes on every simulated path under both seeds. Any positive fraction of this upward adjustment worsens both paired scores on these histories. As the alarm limits and leads are unchanged, attenuation cannot exceed the majority benchmark’s joint pass rate. [Paired path evidence](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=highriskdraws)

## Selectively lowering weakly confirmed high probabilities

The exploratory rule requires original next-twelve-month onset risk of at least 40%, three available economic direction readings and at most one worsening signal. Rising initial-claims growth, tightening credit and slowing building-permit growth each count once. Signals retain the two-month issue lag and the three-month comparison from the high-risk study. The primary probability equals 0.75 times original risk on qualifying readings. Missing signals, stronger confirmation and lower risk receive zero adjustment. The 25% proportional haircut maps the bottom of the high band exactly to the existing 30% warning line. Its magnitude uses no realized future outcome. The recent high-risk cohort suggested which months to discount, making the subsequent replay exploratory. [Study and live estimate](https://horizon-macro-observatory.samel23.chatgpt.site/#discount)

Of 394 mature expansion-issued forecasts, 29 qualified on observed rates. Twenty-five were followed by no new onset and four preceded the January 2008 onset. All 23 recent qualifying issues were quiet. Seven fell in September 2020–March 2021 and sixteen in 2023–2024. The average forecast for those 23 fell from 54.04% to 40.53%. On all 394 issues the quiet months contribute −0.00785548 to the Brier change and the pre-onset months contribute +0.00142826. Their sum is −0.00642722. All of the recent improvement of 0.02502272 comes from quiet months. Removing the motivating decade leaves 276 origins and only six eligible discounts. Four of those were issued in March, April, May and July 2007 before the same recession. Brier in the earlier window increases from 0.06900733 to 0.07053036. These overlapping forecast windows limit the evidence for transferring the observed improvement to another cycle. [Monthly records](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=discount)

| Policy for eligible months | Full Brier | Recent Brier | Observed false months, full / recent | Joint passes / 20,000 | Second seed / 5,000 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Majority benchmark | 0.09306819 | 0.14934614 | 66 / 39 | 2,108 | 491 |
| 12.5% relative discount | 0.08953265 | 0.13594111 | 66 / 39 | 5,818 | 1,418 |
| 25% relative discount | 0.08664097 | 0.12432342 | 66 / 39 | 5,818 | 1,418 |
| 50% relative discount | 0.08278916 | 0.10645005 | 41 / 16 | 19,742 | 4,937 |
| 25% of probability in excess of 40% | 0.09116184 | 0.14207309 | 66 / 39 | 5,818 | 1,418 |

At the primary cutoff a move in original risk from just under 40% to 40% takes the adjusted estimate from nearly 40% to 30%. The final row addresses the jump by subtracting a quarter of the excess above 40%. Both rules improve full and recent Brier on all 25,000 paired paths. The continuous rule yields smaller historical score improvements. Under the primary rule a discounted reading remains at least 30%. Such a prior reading also precludes a pace alarm for a current reading below 30%, which must exceed the starting and previous readings. This preserves the level, pace and majority decisions on the observed history and both the outer yield paths and inner donor comparisons. The score-only control therefore has the same joint result. A 50% haircut can move a reading below the warning line. Both the point decision and donor votes use the repriced four-month sequence for this sensitivity.

In the primary simulation 19,742 paths retain the extra 2001 warning month. Both historical and same-path false-alarm caps hold on 5,898 paths. Their intersection contains 5,818 paths, all of which also meet the observed Brier limits and improve both scores against their own majority benchmark. At 29.09%, the resulting joint pass rate adds 3,710 paths to the original 2,108 and loses none. The new seed produces 1,418 of 5,000 passes against 491 for majority confirmation. Both simulations reuse the same revised economic records and recession dates.

The 50% sensitivity passes the joint test on 98.71% of primary paths. It suppresses 25 quiet-month warnings and four genuine pre-onset warnings on observed yields. The four affected dates precede the 2008 recession, whose first warning in January 2007 still leads its onset by twelve months. An objective that scores only the first warning can miss deterioration in the continuity of later warnings. The 25% primary hypothesis and the alternative strengths are reported together. [Paired path records](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=discountdraws)

## Absolute economic levels behind weak-confirmation discounts

The December 2026 study compares the four earlier weak-confirmation discounts followed by a recession with the 23 recent discounts followed by no new onset. All four 2007 issues precede the January 2008 recession. Two earlier quiet issues complete the original 29-month cohort. The three level tests use zero as a fixed reference. Initial-claims growth is the twelve-month change in smoothed claims, with nonpositive growth counted as healthy. A nonpositive Chicago Fed NFCI credit subindex indicates average or looser credit conditions relative to its historical reference. Nonnegative six-month growth in smoothed building permits counts as healthy. Levels describe conditions at the issue’s two-month observation lag. The directional tests still compare those dated readings with readings three months earlier. A level such as −4% permit growth can qualify as improving after an earlier −8% reading. Data are from the revised provider history. [Interactive study](https://horizon-macro-observatory.samel23.chatgpt.site/#health)

| Level | Four 2007 issues, median [min, max] | 23 recent quiet issues, median [min, max] | Healthy, 2007 / recent |
| --- | ---: | ---: | ---: |
| Claims growth, % | 5.43 [−0.45, 6.88] | 9.11 [−6.97, 673.87] | 1/4, 6/23 |
| Credit subindex | −0.101 [−0.107, −0.080] | 0.014 [−0.112, 0.163] | 4/4, 9/23 |
| Permit growth, % | −7.69 [−13.30, −4.22] | 0.75 [−11.54, 38.11] | 0/4, 15/23 |

The ranges overlap in every column. Five recent claims readings, one credit reading and five permit readings lie within the respective 2007 ranges. Recovery-era extremes pull the recent mean claims growth to 117.24%, compared with the median of 9.11%. Both other earlier quiet issues had falling permits. In August 1995 claims growth was +4.19%, the credit index was −0.146 and permit growth was −7.21%. The May 2006 readings were −10.02%, −0.140 and −3.20%. The four 2007 observations, the two earlier quiet observations and the 23 recent quiet observations form the complete observed high-risk, weak-confirmation cohort. [Download the monthly levels](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=health)

Every conditional discount multiplies original risk by 0.75 only when it has reached 40%, all dated direction comparisons are available and at most one signal has worsened. A zero or positive growth rate for permits and a zero or negative reading for claims or credit each count as one healthy level. The primary rule requires all three. Named sensitivities use the stipulated subset of healthy levels, without optimizing cutoffs. The comparison table uses December 2026 data and includes 394 full, 118 recent and 276 earlier expansion forecasts with mature outcomes.

| Additional level condition | Months adjusted, full / recent / earlier | Full Brier | Recent Brier | Earlier Brier | Original joint / 20,000 | With earlier observed-score and false-alarm limits / 20,000 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Majority benchmark | 0 / 0 / 0 | 0.093068 | 0.149346 | 0.069007 | 2,108 | 1,488 |
| Existing weak-only discount | 29 / 23 / 6 | 0.086641 | 0.124323 | 0.070530 | 5,818 | 0 |
| All three healthy | 0 / 0 / 0 | 0.093068 | 0.149346 | 0.069007 | 2,084 | 1,476 |
| At least two healthy | 10 / 8 / 2 | 0.090858 | 0.141416 | 0.069243 | 5,818 | 211 |
| Claims | 8 / 6 / 2 | 0.091210 | 0.142592 | 0.069243 | 5,818 | 211 |
| Credit | 15 / 9 / 6 | 0.091483 | 0.140491 | 0.070530 | 5,818 | 0 |
| Permits | 15 / 15 / 0 | 0.088237 | 0.133215 | 0.069007 | 5,818 | 2,765 |
| Claims and credit | 5 / 3 / 2 | 0.092251 | 0.146068 | 0.069243 | 5,818 | 211 |
| Claims and permits | 0 / 0 / 0 | 0.093068 | 0.149346 | 0.069007 | 2,084 | 1,476 |
| Credit and permits | 5 / 5 / 0 | 0.091675 | 0.144695 | 0.069007 | 5,818 | 2,765 |

All three levels were healthy in zero of the 29 observed qualifying issues. The primary rule changes one month on 119 primary paths. July 2019 started at 37.68% and rose above the 40% gate on those paths. The March 2020 recession falls inside its forecast horizon, so discounting it increases the score error. The remaining 19,881 paths reproduce the majority probabilities. The all-three rule loses 24 original joint passes relative to majority and 3,734 relative to the weak-only discount. On 5,000 second-seed paths, the original joint counts are 491 for majority, 1,418 for weak-only and 484 for all three. Thirty-one second-seed paths discount July 2019.

The original joint test holds observed Brier in the full and recent windows, keeps the extra warning month before the 2001 recession and respects both observed and same-path 30% false-alarm counts. All policies retain the observed eleven-month lead against ten for the level rule, with 66 full-sample and 39 recent false-alert months. Each adjustment maps original risk of at least 40% to at least 30%, which also preserves the inputs relevant to a sub-30% rising-risk alarm. Alert dates and strict inner-path votes therefore coincide under all the tested policies. The earlier window adds a 27-month observed false cap and its own path-specific 30% comparator.

The permit-only sensitivity improves both full and recent scores against majority on every path and exactly preserves its earlier score. Combining the two-window joint condition with these matched-score constraints yields 5,818 of 20,000 and 1,418 of 5,000 passes. Adding the earlier absolute score ceiling and both earlier false-alarm constraints reduces the original joint counts to 2,765 and 692. Requiring strict same-path Brier improvements in all three windows along with the three-window joint constraints yields zero passes for every tested rule. The weak-only and permit-filtered forecasts express different historical tradeoffs. The first has lower full and recent scores, and the second keeps earlier scores at majority’s level by making no earlier adjustment. These simulations share economic histories, including the recession episodes that motivated the comparison. [Paired simulation evidence](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=healthdraws)

As an observed-data check, enumerate all 18 nonconstant monotone Boolean rules on the three healthy-level flags. A rule of this type can only expand eligibility as more indicators become healthy. Five combinations avoid worsening the earlier-period Brier, all through the same earlier score as majority confirmation. Every one requires healthy permit growth. Requiring just healthy permits gives the lowest full and recent Brier among those five. September 2020 had a 57.16% original forecast. All three indicators improved over the prior three months, yet none had reached its healthy level. No new recession began in its twelve-month forecast window. Omitting that one reduction alone costs 0.00121145 on the recent Brier scale against the broader weak-confirmation rule. These 18 comparisons use the observed history and were suggested by inspecting the same cases.

## Tapering the permit-growth discount during a contraction

The high-band entry rule is the same across this experiment. Original onset risk must reach 40%, all three macro direction comparisons must be available and at most one indicator can deteriorate. The binary permit benchmark then discounts risk by 25% if six-month permit growth is nonnegative. The depth experiment restores part of that discount during modest contractions. For a width of five percentage points, its share is one above zero, falls linearly to zero at −5% and stays zero as contractions deepen. Applied risk equals raw risk times one minus the share times 0.25. Widths of 2.5 and 10 percentage points test sensitivity to that slope. One alternative divides the five-point share by the number of consecutive negative observations. A second exploratory alternative multiplies the five-point share by the remaining fraction of a twelve-month forecast horizon, floored at zero. Both duration rules apply the full share at nonnegative growth. The horizon alternative was introduced after inspecting the historical contraction lengths. [Permit discount study](https://horizon-macro-observatory.samel23.chatgpt.site/#permittaper)

For each issue, the six-month growth calculation uses the three-month trailing average of monthly permits at its two-month feature lag. The streak counts consecutive negative six-month growth observations in the complete calendar series. It can span contraction and expansion months and months outside the high-risk evaluation cohort. The four high-risk, weak-breadth 2007 issues correspond to the 12th, 13th, 14th and 16th negative permit-growth observations of a single contraction. May 2006 captured that same contraction at its second negative observation. Its twelve-month onset window ended before the January 2008 recession.

| Issue | Permit growth | Consecutive negative readings | Subsequent twelve-month outcome |
| --- | ---: | ---: | --- |
| August 1995 | −7.21% | 7 | Quiet |
| May 2006 | −3.20% | 2 | Quiet |
| March 2007 | −13.30% | 12 | January 2008 onset |
| April 2007 | −9.16% | 13 | January 2008 onset |
| May 2007 | −6.23% | 14 | January 2008 onset |
| July 2007 | −4.22% | 16 | January 2008 onset |
| September 2020 | −7.72% | 5 | Quiet |
| April 2023 | −11.54% | 9 | Quiet |
| May 2024 | −1.31% | 1 | Quiet |
| June 2024 | −3.16% | 2 | Quiet |
| July 2024 | −5.01% | 3 | Quiet |
| August 2024 | −4.80% | 4 | Quiet |
| October 2024 | −4.76% | 6 | Quiet |
| December 2024 | −3.44% | 8 | Quiet |

The recent eight excluded quiet issues cluster into three permit-growth contractions, six of the eight coming from the 2024 spell. Their median decline is 4.78% and median duration 4.5 observations. The four 2007 cases have a median decline of 7.69% and duration of 13.5 observations. Five recent magnitudes fall inside the 2007 range and three of the four 2007 magnitudes fall inside the recent range. The observed duration ranges are disjoint. These comparisons use revised source levels and overlapping outcome windows. [Monthly rates, streaks and forecasts](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=permittaper)

| Discount policy | Full Brier | Recent Brier | Earlier Brier | Original joint / 20,000 | With matched hard-rule gains and earlier protection / 20,000 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Majority | 0.09306819 | 0.14934614 | 0.06900733 | 2,108 | 0 |
| Weak confirmation, independent of permits level | 0.08664097 | 0.12432342 | 0.07053036 | 5,818 | 0 |
| Binary permit sign | 0.08823708 | 0.13321514 | 0.06900733 | 5,818 | 0 |
| 2.5-point taper | 0.08806128 | 0.13262814 | 0.06900733 | 5,818 | 5,818 |
| 5-point taper | 0.08769607 | 0.13148120 | 0.06897634 | 5,818 | 5,006 |
| 10-point taper | 0.08702533 | 0.12863315 | 0.06923649 | 5,818 | 0 |
| 5-point taper divided by streak | 0.08785611 | 0.13205478 | 0.06895957 | 5,818 | 5,006 |
| 5-point taper with twelve-month fade | 0.08777496 | 0.13187219 | 0.06892180 | 5,818 | 5,818 |

The stricter last column keeps the original joint conditions, requires strictly lower Brier than both majority and the binary permit rule on the same path in both the full and recent periods, and requires earlier Brier to be no worse than matched majority. Earlier majority and binary permit scores coincide throughout these paths. At 25.03% the five-point rule misses that 29.09% reference. Earlier Brier improves on 17,144 paths and worsens on 2,856. The twelve-month fade improves earlier Brier on those same 17,144 paths and ties the remaining 2,856. All 20,000 paths improve full and recent Brier relative to the binary rule. The guarded pass counts on 5,000 fresh draws are 1,200 for the five-point rule (24.00%) and 1,418 for the twelve-month fade (28.36%). The second seed shares the same realized recessions. Both the full and recent raw observed Brier limits pass under these policies on every path. This leaves an identical ceiling of 5,818 paths for the earlier joint test because their warning decisions coincide.

The narrow taper adjusts one of the eight recent quiet issues and leaves earlier scores untouched. The five-point rule partially restores five recent discounts. In the earlier window it adjusts just May 2006 and July 2007. Its observed Brier improvement of 0.00003099 in that window turns into a deterioration of 0.00007111 if May 2006 is omitted. Omitting July 2007 leaves an improvement of 0.00010221. The twelve-month fade keeps the July 2007 risk at its original 45.11% while reducing May 2006 from 40.45% to 37.42%. Removing May 2006 eliminates its entire earlier gain. On the original 20,000 paths, adding a third absolute Brier and false-warning window gives 3,070 five-point and 4,018 horizon-fade passes. Also requiring all three Briers to improve over matched majority gives 2,826 and 3,598. On observed rates both policies keep the May 2000 warning eleven months before onset, against ten months for the raw level rule, and the full/recent false-warning counts of 66 and 39. [Paired simulation records](https://horizon-macro-observatory.samel23.chatgpt.site/api/download?file=permittaperdraws)
