import { safeAsync } from '@mrpelz/misc-utils/async';
import { rebind } from '@mrpelz/misc-utils/oop';
import { Observable, ReadOnlyObservable } from '@mrpelz/observable';

import { Schedule } from '../schedule.js';

export class ExternalState<T> {
  protected readonly _actualState = new Observable<T | null>(null);

  readonly $exclude = true as const;
  readonly actualState = new ReadOnlyObservable(this._actualState);

  inject(value: T | null): void {
    if (this._actualState.value === value) return;

    this._actualState.set(value);
  }
}

export class ExternalStateSettable<T> extends ExternalState<T> {
  private _isInProgressSetter = false;

  readonly setState: Observable<T>;

  constructor(
    initialValue: T,
    private readonly _setter: (value: T) => Promise<void>,
    schedule?: Schedule,
  ) {
    super();

    rebind(this, '_handleSetState', '_refreshSetState', 'reassert');

    this.setState = new Observable(initialValue, this._handleSetState);
    schedule?.addTask(this.reassert);

    this._actualState.observe(this._refreshSetState);
  }

  /**
   * Sends `setState`, and once more if it has changed in the meantime. This does
   * not depend on `actualState`, which may be outdated.
   */
  private async _command() {
    if (this._isInProgressSetter) return;
    this._isInProgressSetter = true;

    let value: T;
    do {
      value = this.setState.value;
      // eslint-disable-next-line no-await-in-loop
      await safeAsync(this._setter(value));
    } while (value !== this.setState.value);

    this._isInProgressSetter = false;
  }

  /**
   * A new value is always sent. One set before is only repeated if the device
   * is not known to have it, e.g. when switching off a group.
   */
  private _handleSetState(value: T, changed: boolean) {
    if (!changed && value === this._actualState.value) return;

    this._command();
  }

  private _refreshSetState(value: T | null) {
    // a value just being sent must not be replaced by the one from before
    if (value === null || this._isInProgressSetter) return;

    this._isInProgressSetter = true;
    this.setState.set(value);
    this._isInProgressSetter = false;
  }

  /** sends `setState` again if the actual state is known to be another one */
  async reassert(): Promise<void> {
    const { value } = this._actualState;
    if (value === null || value === this.setState.value) return;

    await this._command();
  }
}

export class ExternalStateScheduled<T> extends ExternalState<T> {
  static readonly doNotSet = Symbol('ExternalStateScheduled.doNotSet');

  private _isInProgress = false;

  constructor(
    private readonly _getter: () => Promise<
      T | null | typeof ExternalStateSettableScheduled.doNotSet
    >,
    schedule?: Schedule,
  ) {
    super();

    rebind(this, 'reevaluate');
    schedule?.addTask(this.reevaluate);
  }

  async reevaluate(): Promise<void> {
    if (this._isInProgress) return;
    this._isInProgress = true;

    const [error, value] = await safeAsync(this._getter());

    if (value !== ExternalStateScheduled.doNotSet) {
      const value_ = error ? null : value;

      if (this._actualState.value !== value_) this._actualState.set(value_);
    }

    this._isInProgress = false;
  }
}

export class ExternalStateSettableScheduled<
  T,
> extends ExternalStateScheduled<T> {
  private _isInProgressSetter = false;

  readonly setState: Observable<T>;

  constructor(
    initialValue: T,
    _getter: () => Promise<
      T | null | typeof ExternalStateSettableScheduled.doNotSet
    >,
    private readonly _setter: (value: T) => Promise<void>,
    schedule?: Schedule,
    scheduleReassertSetter?: Schedule,
  ) {
    super(_getter, schedule);

    rebind(this, '_handleSetState', '_refreshSetState', 'reassert');

    this.setState = new Observable(initialValue, this._handleSetState);
    scheduleReassertSetter?.addTask(this.reassert);

    this._actualState.observe(this._refreshSetState);
  }

  /**
   * Sends `setState`, and once more if it has changed in the meantime. This does
   * not depend on `actualState`, which may be outdated.
   */
  private async _command() {
    if (this._isInProgressSetter) return;
    this._isInProgressSetter = true;

    let value: T;
    do {
      value = this.setState.value;
      // eslint-disable-next-line no-await-in-loop
      await safeAsync(this._setter(value));
      // eslint-disable-next-line no-await-in-loop
      await this.reevaluate();
    } while (value !== this.setState.value);

    this._isInProgressSetter = false;
  }

  /**
   * A new value is always sent. One set before is only repeated if the device
   * is not known to have it, e.g. when switching off a group.
   */
  private _handleSetState(value: T, changed: boolean) {
    if (!changed && value === this._actualState.value) return;

    this._command();
  }

  private _refreshSetState(value: T | null) {
    // a value just being sent must not be replaced by the one from before
    if (value === null || this._isInProgressSetter) return;

    this._isInProgressSetter = true;
    this.setState.set(value);
    this._isInProgressSetter = false;
  }

  /** sends `setState` again if the actual state is known to be another one */
  async reassert(): Promise<void> {
    const { value } = this._actualState;
    if (value === null || value === this.setState.value) return;

    await this._command();
  }
}
