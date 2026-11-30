import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { requireCaller } from "../../../gateway/context.js";
import { GitService } from "../git/git.service.js";

@Controller()
export class GitController {
  constructor(@Inject(GitService) private readonly git: GitService) {}

  @Implement(contract.git.status)
  status() {
    return implement(contract.git.status).handler(({ context, input }) =>
      this.git.status(requireCaller(context), input.id),
    );
  }

  @Implement(contract.git.diff)
  diff() {
    return implement(contract.git.diff).handler(({ context, input }) =>
      this.git.diff(requireCaller(context), input.id, input.path, input.staged),
    );
  }

  @Implement(contract.git.log)
  log() {
    return implement(contract.git.log).handler(({ context, input }) =>
      this.git.log(requireCaller(context), input.id, input.limit, input.skip),
    );
  }

  @Implement(contract.git.branches)
  branches() {
    return implement(contract.git.branches).handler(({ context, input }) =>
      this.git.branches(requireCaller(context), input.id),
    );
  }

  @Implement(contract.git.init)
  init() {
    return implement(contract.git.init).handler(({ context, input }) =>
      this.git.init(requireCaller(context), input.id),
    );
  }

  @Implement(contract.git.stage)
  stage() {
    return implement(contract.git.stage).handler(({ context, input }) =>
      this.git.stage(requireCaller(context), input.id, input.paths),
    );
  }

  @Implement(contract.git.unstage)
  unstage() {
    return implement(contract.git.unstage).handler(({ context, input }) =>
      this.git.unstage(requireCaller(context), input.id, input.paths),
    );
  }

  @Implement(contract.git.discard)
  discard() {
    return implement(contract.git.discard).handler(({ context, input }) =>
      this.git.discard(requireCaller(context), input.id, input.paths),
    );
  }

  @Implement(contract.git.commit)
  commit() {
    return implement(contract.git.commit).handler(({ context, input }) =>
      this.git.commit(requireCaller(context), input.id, input.message, input.amend),
    );
  }

  @Implement(contract.git.setIdentity)
  setIdentity() {
    return implement(contract.git.setIdentity).handler(({ context, input }) =>
      this.git.setIdentity(requireCaller(context), input.id, input.name, input.email),
    );
  }

  @Implement(contract.git.checkout)
  checkout() {
    return implement(contract.git.checkout).handler(({ context, input }) =>
      this.git.checkout(requireCaller(context), input.id, input.branch, input.create, input.from),
    );
  }

  @Implement(contract.git.deleteBranch)
  deleteBranch() {
    return implement(contract.git.deleteBranch).handler(({ context, input }) =>
      this.git.deleteBranch(requireCaller(context), input.id, input.branch, input.force),
    );
  }

  @Implement(contract.git.fetch)
  fetch() {
    return implement(contract.git.fetch).handler(({ context, input }) =>
      this.git.fetch(requireCaller(context), input.id),
    );
  }

  @Implement(contract.git.pull)
  pull() {
    return implement(contract.git.pull).handler(({ context, input }) =>
      this.git.pull(requireCaller(context), input.id),
    );
  }

  @Implement(contract.git.push)
  push() {
    return implement(contract.git.push).handler(({ context, input }) =>
      this.git.push(requireCaller(context), input.id, input.remote),
    );
  }

  @Implement(contract.git.abort)
  abort() {
    return implement(contract.git.abort).handler(({ context, input }) =>
      this.git.abort(requireCaller(context), input.id),
    );
  }

  @Implement(contract.git.addRemote)
  addRemote() {
    return implement(contract.git.addRemote).handler(({ context, input }) =>
      this.git.addRemote(requireCaller(context), input.id, input.name, input.url),
    );
  }

  @Implement(contract.git.clone)
  clone() {
    return implement(contract.git.clone).handler(({ context, input }) =>
      this.git.clone(requireCaller(context), input.url, input.path),
    );
  }
}
