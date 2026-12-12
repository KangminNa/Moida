import { Module, type OnModuleInit } from '@nestjs/common';
import { BlobStore, FindQuery, LibraryQuery, LibraryTrashService } from '../platform';
import { BasketController } from './basket/basket.api';
import { BasketQuery } from './basket/basket.query';
import { BasketService } from './basket/basket.service';
import { BasketGetTool, KeepPageTool } from './basket/basket.tool';
import { BasketFindQuery } from './basket/basket-find.query';
import { VaultTools } from './vault-tools';

// 보관함: 스크랩(링크 · 메모)만 둔다. wiki · 그래프 · 세션 모으기 · 에이전트 실행 기록은 2026-12-09에 지웠다.
@Module({
  providers: [BasketService, BasketQuery, BasketFindQuery, BasketGetTool, KeepPageTool, VaultTools],
  controllers: [BasketController],
  exports: [VaultTools],
})
export class VaultModule implements OnModuleInit {
  constructor(
    private readonly library: LibraryQuery,
    private readonly libraryTrash: LibraryTrashService,
    private readonly basket: BasketQuery,
    private readonly basketService: BasketService,
    private readonly blobs: BlobStore,
    private readonly finder: FindQuery,
    private readonly found: BasketFindQuery,
  ) {}

  onModuleInit(): void {
    // 스크랩: 보관함의 읽은 글 · 하나씩 지울 때처럼 바로 지우는 일괄 지우기, 파일을 가리키는 칸
    this.library.register([BasketQuery.LIBRARY_KIND], (a, f) => this.basket.library(a, f));
    this.libraryTrash.register([BasketQuery.LIBRARY_KIND], (a, ids) =>
      this.basketService.removeMany(a, ids),
    );
    this.finder.register([BasketFindQuery.KIND], (a, i) => this.found.found(a, i));
    this.blobs.registerUse(['work.basket_items.blob_hash'], (actor, hashes) =>
      this.basket.usedBlobs(actor, hashes),
    );
  }
}
