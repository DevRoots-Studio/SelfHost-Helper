import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { AppFilesService } from "../files/app-files.service.js";
import { SearchService } from "../search/search.service.js";

@Controller()
export class FilesController {
  constructor(
    @Inject(AppFilesService) private readonly files: AppFilesService,
    @Inject(SearchService) private readonly searcher: SearchService,
  ) {}

  @Implement(contract.files.search)
  search() {
    return implement(contract.files.search).handler(({ context, input }) => {
      const { id, ...options } = input;
      return this.searcher.search(requireCaller(context), id, options);
    });
  }

  @Implement(contract.files.list)
  list() {
    return implement(contract.files.list).handler(({ context, input }) =>
      this.files.list(requireCaller(context), input.id, input.path),
    );
  }

  @Implement(contract.files.read)
  read() {
    return implement(contract.files.read).handler(({ context, input }) =>
      this.files.read(requireCaller(context), input.id, input.path),
    );
  }

  @Implement(contract.files.write)
  write() {
    return implement(contract.files.write).handler(({ context, input }) =>
      this.files.write(
        requireCaller(context),
        input.id,
        input.path,
        input.content,
        input.expectedModifiedAt,
      ),
    );
  }

  @Implement(contract.files.create)
  create() {
    return implement(contract.files.create).handler(({ context, input }) =>
      this.files.create(requireCaller(context), input.id, input.path, input.kind),
    );
  }

  @Implement(contract.files.rename)
  rename() {
    return implement(contract.files.rename).handler(({ context, input }) =>
      this.files.rename(requireCaller(context), input.id, input.from, input.to),
    );
  }

  @Implement(contract.files.remove)
  remove() {
    return implement(contract.files.remove).handler(({ context, input }) =>
      this.files.remove(requireCaller(context), input.id, input.path),
    );
  }
}
