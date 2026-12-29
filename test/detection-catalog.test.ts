import assert from 'node:assert/strict';
import test from 'node:test';
import {
    cameraFieldForSetting,
    clampDetectionLevel,
    detectionCatalog,
    parseDetectionSettingKey,
    toOnOff,
} from '../src/detection-catalog';

test('detection catalog covers the requested switches and alarm flags', () => {
    const ids = detectionCatalog.map(detection => detection.id);
    for (const id of ['motion', 'people', 'vehicle', 'tamper', 'crossline', 'invasion', 'areaEntry', 'areaLeave', 'dropAndTake', 'loiter', 'sceneChange', 'audioAnomaly', 'queue'])
        assert.ok(ids.includes(id), id);

    for (const detection of detectionCatalog.filter(item => item.id !== 'queue')) {
        assert.ok(detection.fields.includes('enabled'), detection.id);
        assert.ok(detection.fields.includes('sound_alarm_enabled'), detection.id);
        assert.ok(detection.fields.includes('light_alarm_enabled'), detection.id);
    }
});

test('detection setting keys and on/off values parse cleanly', () => {
    assert.deepEqual(parseDetectionSettingKey('detection.people.soundAlarm'), { id: 'people', field: 'soundAlarm' });
    assert.equal(cameraFieldForSetting('lightAlarm'), 'light_alarm_enabled');
    assert.equal(toOnOff(true), 'on');
    assert.equal(toOnOff('off'), 'off');
    assert.equal(clampDetectionLevel(75, 'Motion Detection'), 75);
    assert.throws(() => clampDetectionLevel(0, 'Motion Detection'));
});
