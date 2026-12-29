import test from 'node:test';
import assert from 'node:assert/strict';
import {piano,guitar,note,reference,recognizeNote,trainingSummary} from '../assets/ears-sound-memory.js';
test('reference ranges',()=>{assert.equal(piano.length,88);assert.equal(piano[0].hz,27.5);assert.equal(note(69).hz,440);assert.equal(guitar.length,150);});
test('synthetic pitches',()=>{for(const n of [21,40,69,88,108])assert.equal(recognizeNote(reference(n,{instrument:'sine'}),44100)?.midi,n);});
test('silence and consent',()=>{assert.equal(recognizeNote(new Float32Array(44100),44100),null);const rows=Array.from({length:5},()=>({relativePitch:1,relativePace:0,relativeLevel:-1,name:'private'}));assert.equal(trainingSummary('soft',rows),null);assert.deepEqual(trainingSummary('soft',rows,{consent:true}),{version:1,label:'soft',bins:{relativePitch:1,relativePace:0,relativeLevel:-1}});});
