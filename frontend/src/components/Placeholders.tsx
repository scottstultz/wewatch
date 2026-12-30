import { shownAtFirst } from '../utils/episodeWindow'

// Shapes shown while content loads (#468). They use the content's own layout classes, so
// they are its size at every width; .placeholder-* only draws them. All are hidden from
// screen readers, which get LoadingStatus instead.

const range = (count: number) => Array.from({ length: count }, (_, i) => i)

/** A bar as tall as a line of the text around it. */
function Bar({ width }: { width: string }) {
  return <span className="placeholder-text" style={{ width }}>&nbsp;</span>
}

/** Stands in for text inside an element that is really there, such as a heading. */
export function TextPlaceholder({ width }: { width: string }) {
  return <span className="placeholder" aria-hidden="true"><Bar width={width} /></span>
}

/** Any other single control or image; `className` gives its size. */
export function BoxPlaceholder({ className }: { className: string }) {
  return <div className={`placeholder placeholder-box ${className}`} aria-hidden="true" />
}

function Thumbs() {
  return (
    <div className="thumbs-rating">
      <span className="thumb-btn" />
      <span className="thumb-btn" />
    </div>
  )
}

function Card({ library = false }: { library?: boolean }) {
  return (
    <div className="title-card">
      <div className="title-poster title-poster-empty" />
      <div className="title-card-body">
        <span className="title-type-badge"><Bar width="40%" /></span>
        <p className="title-name"><Bar width="80%" /></p>
        {library ? (
          <>
            {/* Two lines, since "Up next" with an episode's name usually wraps */}
            <span className="title-episodes-link"><Bar width="120px" /><br /><Bar width="80px" /></span>
            <div className="title-action-row">
              <Thumbs />
              <span className="title-action-btn"><Bar width="50px" /></span>
            </div>
          </>
        ) : (
          <>
            <p className="title-year"><Bar width="30%" /></p>
            <div className="discover-action-row"><span className="placeholder-box placeholder-add" /></div>
          </>
        )}
      </div>
    </div>
  )
}

/** Twelve fill whole rows at two, three and four columns. */
export function PosterGridPlaceholder({ count = 12, library }: { count?: number; library?: boolean }) {
  return (
    <div className="placeholder placeholder-grid title-grid" aria-hidden="true">
      {range(count).map(i => <Card key={i} library={library} />)}
    </div>
  )
}

export function ShelfPlaceholder() {
  return (
    <div className="placeholder placeholder-shelf suggestion-shelf" aria-hidden="true">
      <p className="suggestion-shelf-heading"><Bar width="180px" /></p>
      <div className="shelf-scroll-container">
        <span className="shelf-arrow" />
        <div className="suggestion-shelf-row">
          {range(8).map(i => <Card key={i} />)}
        </div>
        <span className="shelf-arrow" />
      </div>
    </div>
  )
}

/** Home's rows: large posters for "Continue watching", small ones with a status otherwise. */
export function TitleRowsPlaceholder({ count = 4, large = false }: { count?: number; large?: boolean }) {
  return (
    <ul className={`placeholder title-row-list${large ? ' continue-list' : ''}`} aria-hidden="true">
      {range(count).map(i => (
        <li key={i} className="title-row">
          <div className="title-row-poster title-row-poster-empty" />
          <div className="title-row-body">
            <span className="title-type-badge"><Bar width="56px" /></span>
            <p className="title-name"><Bar width="60%" /></p>
            {large
              ? <span className="title-row-subtitle"><Bar width="75%" /></span>
              : <span className="title-status-badge"><Bar width="64px" /></span>}
          </div>
        </li>
      ))}
    </ul>
  )
}

/** The line with the year, length and so on. Separate bars, so it wraps as the facts do. */
function Facts() {
  return <>{['32px', '52px', '60px', '36px'].map(width => <span key={width}><Bar width={width} /></span>)}</>
}

export function MetaPlaceholder() {
  return <div className="placeholder title-detail-meta" aria-hidden="true"><Facts /></div>
}

/** The poster and facts at the top of a show or person page. `picker` is a person's list menu. */
export function HeaderPlaceholder({ kind, picker = false }: { kind: 'show' | 'person'; picker?: boolean }) {
  const show = kind === 'show'
  return (
    <div className="placeholder placeholder-header show-detail-hero" aria-hidden="true">
      <div className={`show-detail-poster placeholder-box placeholder-poster${show ? ' title-detail-poster' : ''}`} />
      <div className="show-detail-info placeholder-info">
        <p className="show-detail-title"><Bar width="60%" /></p>
        <div className="title-detail-meta"><Facts /></div>
        {show ? (
          <>
            <div className="show-detail-actions">
              <Thumbs />
              <span className="placeholder-box placeholder-status" />
            </div>
            <div className="show-detail-progress-section">
              <div className="show-detail-progress" />
              <span className="show-detail-progress-text"><Bar width="120px" /></span>
            </div>
          </>
        ) : (
          <>
            <div className="person-bio">
              {range(6).map(i => <div key={i}><Bar width={i === 5 ? '50%' : '100%'} /></div>)}
            </div>
            {picker && (
              <div className="discover-watchlist-picker"><span className="placeholder-box placeholder-bulk" /></div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** A show's next episode, in the page header. */
export function UpNextPlaceholder() {
  return (
    <div className="placeholder up-next" aria-hidden="true">
      <div className="up-next-info">
        <span className="up-next-label"><Bar width="48px" /></span>
        <span className="up-next-episode"><Bar width="90%" /></span>
      </div>
      <span className="up-next-btn"><Bar width="80px" /></span>
    </div>
  )
}

/** The genres, trailer and rating in a title page's header. */
export function FactsPlaceholder() {
  return (
    <div className="placeholder placeholder-facts" aria-hidden="true">
      <div className="title-detail-genres">
        <span className="title-detail-genre-chip"><Bar width="48px" /></span>
        <span className="title-detail-genre-chip"><Bar width="64px" /></span>
      </div>
      <span className="title-detail-trailer"><Bar width="100px" /></span>
      <Thumbs />
    </div>
  )
}

function Tabs({ widths }: { widths: string[] }) {
  return (
    <div className="library-tabs">
      {widths.map((width, i) => <span key={i} className="library-tab"><Bar width={width} /></span>)}
    </div>
  )
}

/** The panel with the overview, cast and similar titles. */
export function PanelPlaceholder() {
  return (
    <div className="placeholder placeholder-panel panel" aria-hidden="true">
      <div className="overview-cast-tabs"><Tabs widths={['58px', '28px', '96px']} /></div>
      <div className="overview-text">
        {range(4).map(i => <div key={i}><Bar width={i === 3 ? '60%' : '100%'} /></div>)}
      </div>
    </div>
  )
}

/** A person's filter and sort buttons. */
export function FilmographyControlsPlaceholder() {
  return (
    <div className="placeholder person-filmography-controls" aria-hidden="true">
      <Tabs widths={['20px', '48px', '20px']} />
      <Tabs widths={['72px', '52px']} />
    </div>
  )
}

/** As many rows as a season of `total` episodes shows once loaded. */
export function EpisodesPlaceholder({ total, showAll = false }: { total: number; showAll?: boolean }) {
  const shown = showAll ? total : shownAtFirst(total)
  return (
    <div className="placeholder placeholder-episodes episode-list" aria-hidden="true">
      {range(shown).map(i => (
        <div key={i} className="episode-line">
          <div className="episode-row">
            <span className="episode-checkbox" />
            <div className="episode-info placeholder-info">
              <span className="episode-name"><Bar width="60%" /></span>
              <span className="episode-meta"><Bar width="30%" /></span>
            </div>
          </div>
        </div>
      ))}
      {shown < total && <div className="show-all-episodes-btn"><Bar width="130px" /></div>}
    </div>
  )
}
