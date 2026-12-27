import { jest } from '@jest/globals';
import { watchSilence } from '../src/firehose.js';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('watchSilence', () => {
  it('calls onSilent when no message arrives for silenceMs', () => {
    const onSilent = jest.fn();
    watchSilence(10_000, onSilent, 1000);
    jest.advanceTimersByTime(9_000);
    expect(onSilent).not.toHaveBeenCalled();
    jest.advanceTimersByTime(2_000);
    expect(onSilent).toHaveBeenCalledTimes(1);
  });

  it('a message in between resets the clock', () => {
    const onSilent = jest.fn();
    const watch = watchSilence(10_000, onSilent, 1000);
    jest.advanceTimersByTime(8_000);
    watch.touch();
    jest.advanceTimersByTime(8_000);
    expect(onSilent).not.toHaveBeenCalled();
    jest.advanceTimersByTime(3_000);
    expect(onSilent).toHaveBeenCalledTimes(1);
  });

  it('fires only once until re-armed', () => {
    const onSilent = jest.fn();
    watchSilence(10_000, onSilent, 1000);
    jest.advanceTimersByTime(60_000);
    expect(onSilent).toHaveBeenCalledTimes(1);
  });

  it('fires again after re-arm', () => {
    const onSilent = jest.fn();
    const watch = watchSilence(10_000, onSilent, 1000);
    jest.advanceTimersByTime(11_000);
    expect(onSilent).toHaveBeenCalledTimes(1);
    watch.rearm();
    jest.advanceTimersByTime(9_000);
    expect(onSilent).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(2_000);
    expect(onSilent).toHaveBeenCalledTimes(2);
  });

  it('stop() prevents the callback', () => {
    const onSilent = jest.fn();
    watchSilence(10_000, onSilent, 1000).stop();
    jest.advanceTimersByTime(60_000);
    expect(onSilent).not.toHaveBeenCalled();
  });
});
