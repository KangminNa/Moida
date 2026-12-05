import './_ui/prose.css';

// 없는 페이지
export default function NotFound() {
  return (
    <div className="blog">
      <main className="blog-main not-found">
        <p className="not-found-code">404</p>
        <h1>없는 페이지</h1>
        <a className="blog-more" href="/">
          첫 화면으로
        </a>
      </main>
    </div>
  );
}
