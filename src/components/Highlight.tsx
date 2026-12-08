import { Fragment } from 'react'
import { splitMatches } from '../utils/search'

/** 把搜索命中的片段渲染成 <mark>；空查询时原样返回文本。 */
export function Highlight({ text, query }: { text: string; query: string }) {
  if (query.trim() === '') return <>{text}</>
  return (
    <>
      {splitMatches(text, query).map((part, index) =>
        part.hit ? (
          <mark key={index} className="hl">
            {part.text}
          </mark>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </>
  )
}
